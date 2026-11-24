# Self-API — Referenz (`/api/self/*`)

**Herkunft:** Referenz-Teil von `CLAUDE.md` §Self-scheduling, umgezogen 2026-08-18. Die
Prinzipal-/Scope-Regeln (wer welche Route bekommt, 409-Semantik) und die Disziplin stehen weiter in
`CLAUDE.md`; hier liegen Feldformen, Deckel, Ablehnungen und die curl-Beispiele. Bei Widerspruch
gilt der Code.

**Der Self-Token steht nie in einem Befehl.** Jedes Beispiel schickt ihn als
`-H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)` (zsh, bash): `printf` ist eingebaut, der Wert steht in keiner
Prozesszeile, und die Form trägt keine Anführungszeichen, damit sie auch in einem getippten Brief steht. Ein
`-H` mit `$FLEET_SELF_TOKEN` in seinen Anführungszeichen setzt den Wert in curls Argumente, die jedes `ps` liest
(Richtung, Schritt 13; Prüfung `server/token-im-befehl.test.ts`). `./ctl.sh` liest ihn aus der Umgebung.
Eine Shell ohne `<(…)` (sh, dash, ksh) bricht diese Form mit einem Fehler ab, ohne Anfrage und ohne Leck; dort trägt
`printf x-fleet-self-token:%s $FLEET_SELF_TOKEN | curl -sS -H @- …` den Header in jeder POSIX-Shell, ebenso ohne Prozesszeile. Ihr Preis: curls stdin ist belegt, also kein
`-d @-`.

Owner-Credentials behalten ihre Berechtigung unabhängig vom Audit-Actor: ein Cookie wird als
`{kind:"owner"}` erfasst (`?token=` in der Adresse gilt nur für den Login auf `/`, keine API-Route nimmt es); ein Owner-Bearer mit gültigem `x-fleet-self-token` derselben
Anfrage als `{kind:"session",slot,openedAt,role,label,via:"owner-bearer"}`. `label` ist der Klartext
zum Zeitpunkt der Anfrage, `role` bleibt `lane|main|generic`. Ohne gültigen Self-Token steht der
Owner-Bearer als `{kind: unknown}` im Ledger und bleibt voll berechtigt. Die Self-Türen prüfen
weiter ihren eigenen Self-Token, auch wenn daneben eine Owner-Credential mitgeschickt wird.

## Credential-Auflösung

`server/auth.ts#resolvePrincipal` benennt eine erkannte Credential als `owner` (mit Kanal
`cookie|bearer|query`), `session` (Slot, `openedAt`, Rolle `lane|main|generic`), `device`
(Helper-Credential), oder `guest` (Share-Cookie). Ohne erkannte Credential liefert er `null`;
`machine{why:tick|sensor|policy|boot}` ist der interne Arm des Typs und wird aus keinem HTTP-Request
abgeleitet. Die Session-Rolle verwendet dieselbe Positionsableitung wie `GET /api/self`;
Orchestrator-Labels verleihen hier keine zusätzliche Berechtigung. Das Helper-Token
identifiziert keine einzelne Hardware: `deviceId:"helper-token"` benennt nur die gemeinsame
Credential, keine verifizierte Geräte-ID.

`server/auth.ts#resolveSelfPrincipal` löst für Self-Routen ausschließlich den Header `x-fleet-self-token` als Session auf. Sie behalten
ihre eigenen 401-Antworten mit 400 ms Verzögerung und ihre fachlichen 409-Verweigerungen; der
Resolver erteilt selbst keinen Grant. Owner-, Helper-, Steward- und Share-Türen behalten
ihre eigenen Reihenfolgen und Fehlerpfade. Eine Kombination mehrerer Credentials auf einem Request
ändert damit keine Türentscheidung.

`audit.jsonl` trägt auf jeder neuen Zeile `actor`. `server/audit-log.ts#audit` schreibt den
Actor aus dem asynchronen Kontext; `server.ts#fetch` bindet ihn beim Request-Eingang über
`actorFromPrincipal(resolvePrincipal(req))`. Ohne erkannte Credential steht `{kind:"unknown",why:"no-credential"}`.
Scheduler-Ticks tragen `{kind:"machine",why:"tick"}`, Boot-Arbeit
`{kind:"machine",why:"boot"}`. Ein `audit()`-Aufrufer kann `actor` über `fields` nicht überschreiben.
Das Feld enthält nur die vom Resolver benannten Identitätsmerkmale, keine Token oder Header-Werte.

## position — `GET /api/self` → `position`

Jede Session liest mit ihrem eigenen `FLEET_SELF_TOKEN` ihr Lagebild. Die bisherigen Felder von
`GET /api/self` bleiben erhalten. `position` ergänzt `role`, `taskId`, `programId`,
`receiver`, `harness`, `model` und `waitingOnMe`.

`role` ist `lane`, `program-main`, `orchestrator` oder `generic`.
Program-MAIN beruht auf der Bindung der aktuellen Occupation; `orchestrator`
beruht derzeit nur auf dem Slot-Label und verleiht keine Rechte. Für eine Program-Lane ist
`receiver: {role:"program-main",slot,openedAt}` die lebende gebundene MAIN. Für eine MAIN
ist es die eindeutig gelabelte lebende Orchestratorin. Ohne eindeutig auflösbare Occupation
steht `receiver:null`, nie `owner`. `taskId` und `programId` kommen aus dem Lane-Slot;
die MAIN erhält ihre `programId` aus der aktiven Bindung. Fehlende Werte bleiben `null`.
`harness` und `model` sind die gespeicherten Spawn-Werte; `null` bedeutet Fleet-Default.
`lane` ist `{repo,branch,base}` oder `null`; `base` ist die beim Lane-Start aufgezeichnete Basis
(`Slot.worktree.base`, das Landziel), `null` wenn keine aufgezeichnet ist — nie abgeleitet.
`testinstanz.sh#ti_measure` liest sie als Ziel des Testinstanz-Bands, wenn es von Hand in einer
Lane-Pane läuft.

`waitingOnMe` enthält offene Einträge `{kind,id,slot}` für ungelesene eingehende Nachrichten,
fremde bewaffnete Watches auf die aktuelle Lane, geparkte Sends an ihre Occupation, offene Clarifications, unentschiedene
Fleet-Reports und einen noch offenen Succession-Debt für diesen Nachfolger. `slot` bezeichnet
bei Nachrichten den eigenen Slot, sonst den wartenden Slot; beim Debt den betroffenen Slot selbst.
Die Nachrichtenadresse wird bei jedem Lesen aufgelöst: eine eskalierte Program-Nachricht steht
bis zur MAIN-Bindung bei der Orchestratorin und danach bei der MAIN. Der Blick ist eine aktuelle
Momentaufnahme, keine historische Vollständigkeitszusage. Der mutierende Lane-Brief rendert
denselben Empfänger im Footer als `Empfaenger: <Rolle> Slot <n>`; ohne Empfänger steht dort
`Empfaenger: unbekannt`.
Gelandete, unbeurteilte Program-Reports mit Status `needs-main` oder `complete` und beendeter
Lane erscheinen mit `kind:"fleet-report-landed-unjudged"`; andere offene Reports tragen
`kind:"fleet-report"`. Der Land-Nachweis kommt aus `lane-outcomes.jsonl` ab `reportedAt`.

## gate — `GET /api/self/gate`

Liefert die Gate-Konfiguration dieser Lane plus die aktuell gemessene Suite-Mutex-Sicht. `suiteLock`
ist `null`, wenn kein Lock-Verzeichnis existiert; sonst trägt es `state`
`held|overdue|stale|parked|unknown`, `pid`, `alive`, `identityProven`,
`birth{stored,current,state}`, `acquiredAt`, `ageMs`/legacy `heldMs`, `nextAction`, `reason` und
`effect`. `held`/`overdue` verlangen eine live PID und passenden Prozess-Geburtsabdruck; live PID
mit anderem Abdruck ist `stale` und durch den nächsten Contender reapbar; live PID mit fehlendem,
leerem, malformed oder unmessbarem Abdruck ist `unknown` und wird nicht automatisch gereapt.

**`helper` — gibt es überhaupt eine zweite Maschine?** Dasselbe Objekt, das die Suite-Offer-Tür
mitliefert, aus derselben Lesung: `online` (boolean) · `name` (der Name des ZULETZT gehörten
Geräts, `null` wenn nie eines registriert war) · `mode` (dessen eigene letzte Selbstauskunft,
`null` = hat nie eine gegeben) · `lastSeenAgeMs` (`null` NUR wenn es kein Gerät gibt — nie
„nicht nachgesehen"). `online` ist ALLEIN die Uhr: `lastSeen` jünger als `DEVICE_ONLINE_MS`
(`server.ts#DEVICE_ONLINE_MS`, Default 90 000 ms, `FLEET_DEVICE_ONLINE_MS`). Der `mode` steht
DANEBEN statt eingerechnet: ein Gerät, das schlägt und `quiet` sagt, ist da und nimmt nichts —
und das ist ein anderer Fall als „niemand da", weil nur im ersten Warten etwas bringt. Das ist
absichtlich NICHT die strengere Kandidaten-Lesung (`server.ts#isHelperClaimCandidate`: Owner-Wunsch
UND Selbstauskunft UND frischer Beat); die liest heute nur die Sättigung einer Vorschau-Wartezeit
(`waitPolicy`, unten) und, seit 2026-10-09, die Shard-Zahl eines Audits (`server.ts#auditShardCount`:
freie Plätze solcher Geräte minus einer). Ob ein Post-Land-Audit startet, fragt seit 2026-10-08 nicht
mehr, ob ein Helfer da ist: auf einer Helfer-Installation wartet es auf ihn, ohne Frist und ohne
Mac-Rückfall (`view=work`).
`takesModules` (seit 2026-09-28) beantwortet die engere Frage „nimmt irgendwer eine EINGEENGTE
Vorschau?": `true` genau dann, wenn IRGENDEIN Gerät im selben Fenster in seinem letzten Heartbeat das
Feature `lane-suite-modules` gemeldet hat (`server.ts#helperTakesModules`) — nicht nur das
zuletzt gehörte. Es folgt also aus `online`, nie umgekehrt.

**`localProof.offerBody` — der fertige Body für `POST /api/self/suite-offer`** (seit 2026-09-29).
`server.ts#laneLocalProof` legt ihn neben `localProof`s übrige Felder, solange eine Vorschau
geschuldet sein KANN (`isolatedPreview` ist `true` oder `"self-assess"`): `{}` ist der volle Lauf,
`{"modules":[…]}` der eingeengte — dieselbe Liste wie `localProof.modules`, nie eine zweite
Rechnung. Er ist kein Urteil: ob der Lauf geschuldet ist, sagt `isolatedPreview` samt der Regel in
`AGENTS.md` §Verify; der Body erspart nur das Zusammensetzen. Er fehlt bei `isolatedPreview: false`
(auch in jedem Fremdrepo, `steps: []`) und mit `localProof: null`. Ein eingeengter Body braucht
`helper.takesModules`, sonst antwortet die Tür `offer: null` (§suite-offer).

**Automatischer Preview-Default (Land-Ziel + belegter Diff).** `localProof.preview` nennt
`default: none|full|modules`, `reason`, `target` (`state: known|unknown`, `via: laneBaseRef`,
bei known `branch`/`sha`, sonst `reason`), den fest gelesenen `diff{baseSha,headSha,treeSha}`
und `coverage{state,named,anchors,reasons}`. `baseSha` ist nur Diffanker, kein Land-Ziel.
Bei geschuldeter Preview nach `main` ist `offerBody` immer `{}`. Ein belegter Nicht-main-Diff
bekommt automatisch die Module aus `suite-modules.ts`, einschließlich `modulePlanFor`-Fixture-Hülle
(`preview.plan` benennt hinzugezogene Writer und gepflanzte Fixtures). Unknown-Ziel, unbekannte
Symbole, globale Seams, Wrapper oder fehlende ausführbare Checkanker ergeben einen begründeten
vollen Fallback. Fehlende alte Zielmetadaten erfinden kein Nicht-main-Ziel: die bestehende
Land-Auflösung wird gefragt und ihr nicht auflösbares Ergebnis bleibt unknown.
Docs-only/keine geschuldete Preview und Fremdrepo-Verify behalten ihren Vertrag. Die bestehende
MAIN-Abweichung über validierte Modulnamen bleibt mit Begründung möglich; sie ändert weder
Land-Gate noch Audit. `helper.takesModules:false` lässt die Empfehlung bestehen und die bestehende
Offer-Tür verweigert deren Minting mit Grund; lokal gezielt laufen oder begründet voll anbieten.

## Operative gehaltene Sicht — `GET /api/operational-view`

Ein Owner-GET hinter der bestehenden Owner-Auth, auch für die Orchestratorin mit ihrer
Owner-Credential. Ein Orchestrator-Label oder Self-Token erteilt kein neues Recht.
Lane-, Share-, fehlende und falsche Credentials werden vor dem Datenzugriff abgewiesen;
auf einem Share-Host existiert die Route nicht. Diese Sicht liest keine Memorytabellen und liefert
keine Memoryinhalte.

`schema: "fleet.operational-view/v1"`, `scope: "owner-metadata"`, `bootEpoch`, `computedAt`,
`revision` (berechneter Stand), `observedRevision`, `freshness: "fresh" | "unknown"`,
`pending`, `inflight`, `failed` und `sources` unterscheiden Boot, Beobachtung und Berechnung.
Je Quelle (`queue`, `bindings`, `addresses`, `git`, `gateAudit`) stehen Revision,
`computedRevision`, `observedAt`, `cadenceMs`, `ageMs`, `basis` und
`state: fresh | pending | failed | stale | unknown`. Revisionen sind Hashes der Quellenstände,
keine geschätzten Zeitmessungen. `unknown` nennt betroffene Quellen und Gründe.

Die Erneuerung hängt an `saveState`/`saveStateNow`, dem Abschluss von `tickGit` und einem
Beobachter im bestehenden `AUTOS_TICK_MS`-Takt. Bursts werden über eine Microtask gebündelt;
während eines Produzenten läuft höchstens eine nachfolgende Erneuerung. Unveränderte Revisionen
erneuern nur die Quellenbeobachtung, ohne neue Folds, Git- oder Ledgerarbeit. Externe Ref- und
Ledgeränderungen werden im Hintergrund an Dateistempeln erkannt. Git-Beobachtung stammt
ausschließlich aus dem abgeschlossenen bestehenden Git-Tick (`GIT_TICK_MS`); die Revision
enthält auch den beobachteten Occupant. Ein GET beobachtet keine Quelle und rechnet nichts nach.

Frisch bedeutet: Berechnung passt zur beobachteten Revision, kein Refresh wartet/läuft/ist
fehlgeschlagen, und jede Quellenbeobachtung ist jünger als ihr benannter Takt. Genau am
Taktalter ist die Quelle `stale`; ein verpasster Tick kann alten Stand daher nicht frisch nennen.
Boot, fehlende Ledgerquelle und gescheiterte Erneuerung bleiben ausdrücklich `unknown`.
Der alte berechnete Stand darf als solcher lesbar bleiben; `data.startable` ist dabei leer.
`snapshot.ts` bleibt der tatsächliche Berechnungszeitpunkt: beispielsweise `idleS` wird nicht
bei jedem GET hochgezählt und als neue Messung verkauft. Beobachtetes Output wechselt die
Quellenrevision; unveränderte Quellenbeobachtung ist keine neue Snapshot-Messung.

`data` hält die unveränderte Metadatenform von `buildStateSnapshot`, Queue-IDs/Status/Program/Hold/
`after`, Program-Bindungen, Nachrichten-IDs mit Lesestatus und aufgelöstem Occupant, Auditstände,
`exceptions` mit IDs/benannten Gründen und vom vorhandenen Startplan bereits autorisierte
`startable`-IDs mit `by: release | policy`. Bindungen ohne passende `openedAt` **und**
`sessionId` sind `unknown`, nie die heutige Besetzung einer recycelten Slotnummer.
Es gibt keine Nachrichten-, Brief-, Hold- oder freien Fehlertexte und keine Credentials.
Ein fehlender Ledger oder roter/unbekannter Audit nennt seine offene Grenze.

`diskSpace` zeigt den Host-Platzsensor unabhängig von der Metadatenberechnung: `state: ready | disk-space-held`,
`reason: low-free-space | measurement-failed | null`, `path` (der Temp-Pfad dieses Servers aus
`TMPDIR`, sonst der OS-Default), `measuredAt`, `freeBytes`, `totalBytes`, `minimumFreeBytes`, `writerReserveBytes`,
`runningWriters`, `reservedBytes` und `availableBytes`. Gemessen wird mit `statfs.bavail * bsize`
(`totalBytes`: `blocks * bsize`) im Dispatch-Takt und unmittelbar vor einem lokalen schweren Start; GET misst nicht nach.
Defaults sind 4 GiB Mindestrest und 3,6 GiB je laufender lokaler Suite; positive endliche Overrides
stehen in `FLEET_DISK_MIN_FREE_GIB` und `FLEET_DISK_WRITER_GIB`. Ungültige Overrides behalten den
Default. Beide werden auf ein Viertel von `totalBytes` gekappt (`server/disk-space.ts`), damit ein
Dateisystem kleiner als der Mindestrest nicht dauerhaft hält (Workhorse: `/tmp` ist ein tmpfs mit
3,84 GiB); ab 16 GiB ändert sich nichts, und `minimumFreeBytes`/`writerReserveBytes` zeigen die
gekappten Werte. Starts brauchen `freeBytes - reservedBytes >= minimumFreeBytes`. Hält der Platz ein
lokales Audit, schreibt der Drain einmal je Zustand `post-land audit WAITING: … disk-space-held …`.
Gezählt werden lokale Server-Gates (`serverRuns` ohne Audit-Doppelzählung), das lokale
Post-Land-Audit (`auditRunningRepo`) und ein lebender fremder Holder des Suite-Mutex
(`FLEET_SUITE_LOCK`, sonst `/tmp/fleet-e2e.lock`). Eigene Mutex-Holder und eigene
Kindprozesse zählen nicht zusätzlich. Die Mutex-Sonde liest nur PID und Eltern-PIDs und
prüft mit Signal 0; sie verändert den Mutex nicht. Offene/startende Lanes, Remote-Audits
und Remote-Vorschauen zählen 0. Der Halt lässt Audit-Covers dauerhaft
liegen und Lane-Zeilen startfähig in der Queue. Der nächste Dispatch-Takt nimmt sie automatisch
wieder auf. Fehlende Messung hält Starts mit explizitem Grund, sie beendet keinen Lauf.
`data.startable` bleibt während des Platzhalts und bei mindestens zwei Takte alter Messung leer.
`./state.sh --brief` zeigt Zustand, freie Bytes, Mindestrest, Reserve, Messort und Messzeit.

Diese Sicht ist kein Ledger und keine Policy. Start-, Reverse-, Land- und Deploytüren prüfen
ihre Quellen weiterhin selbst; keine Handlung liest cached readiness.
Wire/Server/CLI/Docs/Probes: apply; Browser-UI: not-applicable.

`./state.sh --brief` und `./register.sh --brief` lesen direkt diese Route, höchstens 40 Zeilen.
Beide rufen `./ctl.sh get /api/operational-view --json` auf und parsen dessen Ausgabe.
Die bestehende Controller-Auflösung findet den Haupt-Checkout auch aus einer Lane;
`FLEET_CTL_HOME` überschreibt dieses Home. Host/Port kommen aus dessen `.env` (oder
`FLEET_CTL_URL`), die Owner-Credential aus `FLEET_CTL_TOKEN`, `FLEET_TOKEN` oder
`<home>/fleet.json`; Credentials bleiben außerhalb von argv und Output.
Fehlende Credential, abgewiesener Lane-Zugriff, unerreichbare Quelle oder ein alter
Server/ein anderes Schema ergeben `unknown`, ohne Vollfallback. Die unknown-Zeile nennt
ausdrücklich `./state.sh --full` beziehungsweise `./register.sh --full`.
Die Kurzformen nennen Schema, Scope, Revisionen, Frische, IDs, Gründe und ausgelassene Zeilen.
`--full` ruft die volle Diagnose ausdrücklich auf; Standard, `--since` und `--archived`
behalten ihre bisherige Bedeutung. Die Kurzsicht hat keine Vollausgabe-Bytezählung mehr:
ihre Kostenprobe misst tatsächliche Fixture-Arbeit und Bytes separat.

## autos delete — `DELETE /api/self/autos/:id`

Die Session löscht ausschließlich ein Auto ihres eigenen Slots; der Slot wird aus dem lebendigen
Self-Token abgeleitet. Dies gilt auch für Lanes, wie bei `POST /api/self/autos`. Eigener Eintrag:
200 `{ok:true}`; fremder Slot: 409 ohne Mutation; unbekannte Id: 404. Kein Body erforderlich.

## autos — `POST /api/self/autos`

Use them to schedule a future check-in on yourself, e.g. right before you'd otherwise go idle waiting on
something:

```
curl -X POST http://<fleet-host>:<port>/api/self/autos \
  -H "content-type: application/json" \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  -d '{"text":"check whether the CI run finished and report", "everySec":null, "inSec":1800, "idleSec":60}'
```

Field shape matches the owner's `POST /api/slots/:id/autos` exactly: `text` (the prompt to deliver),
`everySec` (interval in seconds, or `null` for one-shot), `inSec` (delay before the first/only run), `idleSec`
(only fire once the pane has been quiet this long — 0 = always). Any `slot` field you send is ignored — the
route hard-binds to whichever slot your token belongs to, so this can never be pointed at another session.
Same guard rails as the owner route apply: max 5 active schedules per slot, minimum 10s interval, mandatory
run cap.

Die Antwort enthält `delivery: {class:"buendelbar", maxDelaySec:<FLEET_DELIVERY_BUNDLE_SEC>,
flushedBy:"sofort-Zustellung oder Cache-Kante"}`. `auto.nextAt` ist der Fälligkeitszeitpunkt;
die Paste kann durch die Bündelung bis zu `delivery.maxDelaySec` Sekunden später kommen
(Default 900, Bündelung d6d75307, `server.ts#deliveryClass`). Eine sofort-Zustellung an denselben
Slot oder die Cache-Kante spült das Bündel früher; `idleSec:0` hebt dieses Bündelfenster nicht auf.
A schedule's last run (a one-shot, or the last of a counted auto) waits while your session is busy or on a blocking
screen, however long that takes, so a chain that re-arms itself there doesn't end unnoticed; an earlier run is counted
as skipped once it is 10 minutes overdue. With no agent in the pane the run is spent, and `lastResult` says so.

Bei einem One-Shot (`everySec:null`) setzt `tickAutos` jedoch `deliveryClass:"sofort"` statt der oben beschriebenen Standardklasse, sodass er bei Fälligkeit ohne Bündelfenster zugestellt wird; wiederkehrende Autos bleiben `buendelbar`, und Busy-, Quiet-Hours- und Harness-Gates gelten unverändert.

Empfänger ist **dein Slot mit deinem Occupant**, nie eine Rolle: das Auto trägt `slotOpenedAt` (der
Occupant, der es angelegt hat), und `server.ts#tickAutos` stellt es mit `address:{kind:"slot"}` zu.
Ein Orchestratorinnen-Label macht es also nicht zur Rollen-Zustellung — vorher löste
`server.ts#deliveryAddress` einen solchen Slot zu `{kind:"orchestrator"}` auf, und bei null oder zwei
Slots mit diesem Label endete das Auto in `failed: no current role occupant — nothing typed`
(Self-Auto `0b781fcc`, Slot 9, 2026-10-02: eine Lane mit „orchestratorinnen" im Label war der
zweite Kandidat). Hält der Slot inzwischen einen anderen Occupant, wird das Auto verworfen statt
zugestellt: `enabled:false`, `lastResult: "skipped — slot occupant changed (…)"`, Audit `auto_skip`.
Dieselbe Zustellung gilt für Owner-Autos (`POST /api/slots/:id/autos`), weil beide Türen
`server.ts#createAutoForSlot` und `tickAutos` teilen. Ein Altbestand ohne `slotOpenedAt` geht ohne
Occupant-Prüfung an den Slot.

Trifft ein One-Shot auf einen belegten Composer (ein ungesendeter Entwurf in deiner Pane), wird er
seit 2026-10-09 **geparkt statt verworfen** (`server.ts#parkFleetSend`): `lastResult: "parked —
composer occupied (<N> chars); typed once it is empty"`, und sobald der Composer leer ist, tippt
Fleet ihn genau einmal und bucht `lastResult: "sent"` (Audit `auto_fire` mit `parked`). Fleet leert
dabei nie einen Entwurf und schickt kein Enter dahinter. Ein wiederkehrendes Auto wird nicht
geparkt: es behält seinen nächsten Lauf. Wie lange so etwas wartet und wann der Owner davon hört,
steht unter §watch (Abschnitt `Geparkt hinter einem Entwurf`).


## watch — `POST /api/self/watch`

Das Prinzip (EIN Slot, GENAU EIN Weckruf auf `laneWatchSignal`; seit `5da9c4d` auch
`{kind:"merge"}` und `{kind:"audit"}`) steht in `CLAUDE.md` §Self-scheduling. Die Referenz:

```
curl -X POST http://<fleet-host>:<port>/api/self/watch \
  -H "content-type: application/json" \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  -d '{"target": 5, "idleSec": 60}'
```

- `target` = der Slot, auf den du wartest. `idleSec` = DEINE Ruhe-Schwelle (`0` = sofort zustellen; ist deine
  Pane beschäftigt, bleibt der Watch armed und die Nachricht verfällt NICHT).
- **Für einen ARBEITENDEN Controller oder eine MAIN ist `idleSec:0` der einzige Wert, der zustellt.**
  Der Default 60 verlangt eine Minute Pane-Ruhe, und eine Session, die zwischen zwei Zügen nie so
  lange still ist, bekommt nichts — gemessen 2026-09-07 04:47–05:20 an Slot 10: zwei Lane-Watches
  endeten `subject-gone`, weil die Lane gelandet und ihr Slot geschlossen war, ehe die Pane 60 s
  ruhig wurde, und ein Merge-Watch blieb `pending`. Dieselbe Messung nennt die zweite Hälfte der
  Regel: jedes unzugestellte ODER unquittierte Event hält Zustellbudget
  (`server.ts#slotDeliveryBudget`), weshalb dort „max 5 active watches per slot" stand, während nur
  drei Watches armiert waren — also die zugestellten Events auch ACKEN
  (`POST /api/self/events/:id/ack`). `ctl.sh watch` setzt `idleSec` deshalb von sich aus auf 0 und
  `ctl.sh events --ack` räumt den Deckel (`docs/controller.md` §Werkzeuge).
- **Ein Weckruf je Tick, nicht je Event (seit c14fcd75, `server.ts#deliverFleetEventBundle`).**
  Feuern in derselben Tick-Runde mehrere zustellbare Events für DICH, bekommt deine Pane genau
  EINE Zeile: `[fleet] 3 events for this session: <id> (<kind>), … Each full text stays on its
  event …`. Der Volltext bleibt am Event: `GET /api/self/events/<id>` liefert `{event, text}` —
  `text` ist exakt die Nachricht, die ein einzelnes Event getippt hätte, gerendert aus der Zeile.
  Quittiert wird weiter JE Event (`POST /api/self/events/<id>/ack`). Ein einzelnes Event behält
  seine volle Nachricht wie bisher. Der Crash-Marker gilt für alle Zeilen des Bündels gemeinsam:
  alle stehen `send-uncertain` und sind gespeichert, BEVOR tmux angefasst wird; eine
  Vor-Paste-Verweigerung (belegter Composer) setzt alle samt `attempts` zurück auf `pending`.
  Die Lese-Tür ist an deine Occupation gebunden (fremd oder ersetzt: 409, unbekannt: 404).
- **Geparkt hinter einem Entwurf (seit 2026-10-09).** Hält dein Composer einen ungesendeten Text,
  bleibt ein Event `pending` unter dem Composer-Hold. `GET /api/self/events/<id>` liefert dann
  zusätzlich `delivery: "parked"` und `parked: {draftChars, since, holds, nextProbeAt}`. Das ist
  dasselbe Wort wie im `/send`-Beleg mit `whenFree`, und es entfällt, sobald das Event getippt ist.
  Die Owner-Liste `GET /api/events` trägt an derselben Zeile `parked`. Die Slot-Zeile in
  `/api/sessions` zählt unter `parkedSend` alles, was hinter dem Entwurf DIESES Occupants wartet:
  geparkte Owner-Sends, geparkte Fleet-Texte und gehaltene Events. Fleet-eigene Hinweise an die
  Orchestratorin (Rückfrage `attention-orchestrator`, `program-event-orphan`, `report-orphan`)
  und One-Shot-Autos parken in derselben Liste (`server.ts#parkFleetSend`). Ihr Deckel zählt
  getrennt: je Slot 3 Owner-Sends und 3 Fleet-Texte. Ein Fleet-Text wartet höchstens 2 h
  (`PARKED_FLEET_TTL_MS`), und vor seiner Paste läuft die Prüfung seines Absenders erneut.
  Wartet etwas länger als `PARKED_HINT_MS` (120 Ticks, in Produktion 10 min), bekommt der Owner
  GENAU EINE Inbox-Zeile `harness-block` mit `payload.tool: "composer-held"`
  (`server.ts#tickParkedHints`). Solange dieselbe Wartestrecke anhält, kommt keine zweite. Erst
  wenn alles zugestellt oder verworfen ist und eine neue Verweigerung kommt, darf sie wieder
  erscheinen. Fleet leert nie einen Entwurf und schickt kein Enter dahinter. Anlass: Am 08.10.
  von 20:10 bis 20:49 hielt ein liegengebliebenes `/goal` den Composer der Orchestratorin (Slot 9),
  und jede Fleet-Zustellung an sie wurde verworfen.
- **`delivery: "pane" | "inbox"`** ist ein Abo-Fakt (fehlt = `pane`). Ein `inbox`-Event wird nie
  getippt — keine Zeile, kein Bündel, kein Paste (3ed20749: eine owner-besetzte Pane bekäme
  sonst Maschinentext in den Composer) — und steht mit `status: "inbox"` in `GET /api/self` und
  unter `GET /api/self/events/<id>`. **Seit c14fcd75 darfst du es selbst quittieren**
  (`POST /api/self/events/<id>/ack`, 200 statt früher 409): es ist dein eigenes Event und hält
  dein Zustellbudget, bis jemand es schließt. Der Owner kann es weiterhin über
  `POST /api/events/<id>/ack` schließen; die Audit-Wörter trennen die beiden (`fleet_event_ack`
  vs. `fleet_event_owner_ack`). Eine Owner-Zeile OHNE Empfänger (`receiverSlot: null`, z. B. ein
  Owner-Inbox-Report) bleibt für jede Session 409 `inbox event — acknowledgement belongs to the owner`.
- **Texte über 32 KiB werden nie gepastet (seit 1e170a25, `server.ts#PASTE_MAX_BYTES`).** Das gilt
  für JEDEN Sendeweg (`server.ts#sendText`: Owner-`/send`, Briefe, Events, Entscheide): der Text wird
  ganz unter `streams/pane-inbox/slot<N>-<openedAt>/<sha16>.txt` abgelegt, und die Pane bekommt EINE
  Zeile `[fleet] message <sha16>: <N> bytes (sha256 <hex>) … Read the complete text from <pfad>`.
  Lies die Datei, bevor du handelst; der sha256 in der Zeile prüft sie. Die Schwelle ist die
  Messung, kein Vorsichtswert: der größte je angenommene Send war ein 17.359-Byte-Brief (alle 272
  `send`-Zeilen in `audit.jsonl` bis 2026-09-18), und der Kopfverlust von 1e170a25 traf einen
  langen Owner-Paste. Trail: je abgelegtem Text eine Zeile `pane_inbox_stored` (Bytes, sha256,
  Pfad — nie der Text); die `send`-Zeile daneben zählt die Bytes der einen Zeile. Die Datei wird
  nicht aufgeräumt.
- Ein `slot`-/`from`-Feld im Body wird ignoriert — die Route bindet hart an deinen Token-Slot, genau wie
  `/api/self/autos`. Sie kann strukturell in keine fremde Pane tippen.
- Deckel: **5 armed pro Slot** (`WATCH_MAX_PER_SLOT`, geteilt mit dem Owner-Pfad). Ein zweites noch
  armed Abo auf dasselbe Ziel gibt DENSELBEN Watch zurück (`existing:true`), nie einen zweiten.
- Reicht eine Lane ihren Fleet-Report selbst ein, entwaffnet der Server den armed Lane-Watch genau des
  Empfänger-Occupants auf genau diese Lane. `lastResult` nennt die Report-ID, `firedAt` bleibt `null`,
  und der Watch-Tick mintet danach kein redundantes `lane-ready`-Event. Merge-Watches bleiben armed:
  ein Land ist ein anderer Fakt. Program-Reports verwenden dafür die lebende Program-MAIN-Bindung,
  programlose Reports ihre exakte Lane-Watch-Evidenz; ein Owner-Inbox-Report entwaffnet nichts.
  Für den Program-Report nennt der schnelle Inbox-Hinweis die Eintrags-id binnen eines 5-s-Ticks
  nach dem 3-s-Leerlauf-Tor. Der Watch bleibt entwaffnet, und es entsteht kein FleetEvent.
- Ablehnungen, jede sagt „dieser Watch könnte nie feuern": `bad target` (400) ·
  `a session cannot watch itself` (400) · `target slot not active` (400) ·
  `target is not a lane — done-looking only classifies lanes` (409) ·
  `the ⚙ steward is never classified done-looking` (409) ·
  `harness <id> is not automatable — its slot never reads as alive to the done-looking predicate, so
  this watch could never fire` (409, nur `{kind:"lane"}`: `aliveInfo` faltet `harnessAutomatable` in
  `alive`, beide Looking-Prädikate verlangen `alive === true` — ein abgelehnter Harness kann nie
  klassifizieren; `{kind:"merge"}` liest den Merge-Terminalfaktor, nicht `laneSignalView`, und bleibt
  erlaubt) · `max 5 active watches per slot` (400). Dazu die
  Prinzipal-Ablehnung: als LANE 409 (oben).
- `{kind:"merge"}` bleibt beim ersten späten Abo level-getriggert: ein persistiertes Terminal feuert
  sofort. Hat dieses Terminal für denselben Empfänger bereits einen Watch gefeuert, wird ein
  erneutes Abo ohne neueren laufenden Merge mit 409 abgelehnt, statt den verbrauchten Watch als
  `existing:true` zurückzugeben oder das alte Terminal erneut zuzustellen. Sobald ein neuer Merge
  reserviert oder läuft, entsteht dagegen genau ein neuer armed Watch; dessen Duplikat bleibt
  idempotent und gibt seine neue ID mit `existing:true` zurück.
- **Was die Nachricht ist und was nicht:** sie nennt Slot, Branch und die Fakten (`N ahead / M dirty`) und
  sagt ausdrücklich, dass „LOOKS done" ein Server-Prädikat ist und kein Bericht der Lane — die vier
  Zwillingszustände oben sind ihr nicht unterscheidbar. **Nie auf diese Nachricht allein landen.** Pane lesen.
- **Seit 2026-09-13 trägt `lane-ready` das eigene Wort der Lane** (`lane-signals.ts#LaneSelfWord`,
  gelesen beim ZUSTELLEN, nicht beim Minten, gejoint auf Slot + `openedAt` + Branch):
  `Terminal report from that lane: NONE on file … PREMATURE` oder `… <reportId> (status=…) is on file`,
  dazu ein noch `open`/`claimed` Preview-Suite-Angebot dieser Lane. Anlass, gemessen 2026-09-12 an
  Program-MAIN Slot 6: drei von vier Weckrufen trafen eine Lane, die ihre Verifikation im HINTERGRUND
  fuhr (Suite-Ticket, Monitor, Shells) — formal idle + clean + ahead>0, aber ohne Report; nur die
  vierte hatte gefilt. Das Feld trennt den vorzeitigen vom echten Fall ohne Pane-Lesung, **ersetzt sie
  aber nicht**: eine Lane kann nach dem Report weiterarbeiten (Slot 1 bot danach noch eine Suite an).
  `not read` heisst, der Join konnte nicht laufen — nie „keiner". Das Prädikat selbst ist unverändert;
  ein Kind-Prozess-Sensor existiert nicht (eine idle Claude-Pane hat dauerhaft Kinder: caffeinate, MCP).
- Stirbt das Ziel, während du wartest, wird der Watch entwaffnet statt gelöscht, mit Grund
  (`target session ended — no notification will come`) — sichtbar in `GET /api/self`. In die Pane kommt dabei
  NICHTS.
- **Stirbt das Ziel, NACHDEM der Watch gefeuert hat, das Event aber noch nicht zugestellt ist**
  (deine Pane war beschäftigt, ein Owner-Draft stand im Composer), wird das Event terminal als
  `subject-gone`: nie gepastet, nie ackbar (409), und es belegt kein Zustellbudget mehr. Es ist
  ausdrücklich NICHT `receiver-gone` (du lebst) und NICHT `acknowledged` (du hast nichts gelesen).
  Grund, gemessen am 2026-08-30 (Event `e1ff06ac9911f854e752d71a`): ein lane-ready-Event hielt sich
  2005 Ticks lang, während seine Lane landete und ihr Slot recycelt wurde — und tippte sich Stunden
  später über eine Lane in die Pane, die es nicht mehr gab. Ein Event, dessen Subjekt noch LEBT und
  identisch gebunden ist, bleibt dagegen `pending` und wird zugestellt, sobald dein Composer frei
  ist. Ein Halt am belegten Composer zählt dabei NICHT als Zustellversuch (`attempts` bleibt stehen;
  gezählt werden Holds als `fleet_event_held` im Audit-Trail).
- Wird ein sofortiges Event mit `receiverAddress:{kind:"program"}` wegen einer fehlenden MAIN
  `receiver-gone`, erhält die eindeutig lebende Orchestratorin einmal einen Hinweis mit Event-ID
  und Program-ID. Er nennt die bestehende Ereignis-Sicht und erteilt kein Recht. Fehlt eine
  eindeutige Orchestratorin, nennt `fleet_event_receiver_gone` im Audit `escalation none`.
  Grüne bündelbare Events, Program-Reports sowie Nachrichten und Rückfragen bleiben auf ihren
  eigenen Wegen; die Standard-Nachfolge bindet offene sofortige Events weiterhin um.
- **Ein belegter Composer wird nicht jeden Tick neu angetippt — der Hold-Backoff (K1, seit
  2026-09-11).** Eine Vor-Paste-Verweigerung sagt etwas über eine PANE, und die ändert sich zwischen
  zwei Ticks nicht. Nach der ersten Verweigerung wartet der Server deshalb **2 Ticks**, dann 4, 8,
  … bis zur Decke von **12 Ticks** (`HOLD_BACKOFF_BASE_MS`/`HOLD_BACKOFF_MAX_MS` in `server.ts`,
  beide aus `FLEET_AUTOS_TICK_MS` abgeleitet — bei der Default-Kadenz 5 s also 10 s bis maximal
  60 s). Was du daraus lesen darfst:
  - **Die Decke ist die Zusage — plus einen Tick, und das ist keine Formalie:** ist dein Composer
    frei, wird die Zeile nach `HOLD_BACKOFF_MAX_MS` wieder angetippt, aber angetippt wird nur AUF
    einem Tick. Die belastbare Schranke ist also `HOLD_BACKOFF_MAX_MS + ein Tick` (plus die Dauer
    der Probe selbst). Gemessen am 2026-09-11 im Abnahmelauf: 3098 ms gegen eine Decke von 3000 ms
    bei `tickMs 250` — der Worst Case, nicht ein Ausreißer. Der Check in `e2e/watch.ts` prüft gegen
    6000 ms, also das Doppelte der Decke; er kann diese Differenz daher nicht sehen. Ein Backoff
    WÄCHST nie über die Decke hinaus; ewiges Schweigen ist kein Erfolg.
  - **Der Zustand ist prozesslokal.** Ein Serverneustart beginnt mit einer FRISCHEN Prüfung (also
    früher als angekündigt, nie später) und stellt nie eine Zustellung fest, die nicht stattfand.
  - **Er gehört dem Paar (Event, Empfänger-Occupant).** Slot + `openedAt` + `sessionId`: ein
    recycelter Empfänger erbt den Retry eines toten nie, und zwei Events auf derselben Pane zählen
    getrennt.
  - **Der Trail bleibt `fleet_event_held`, wird aber lesbar:** die Zeile trägt neben dem Text
    `phase` (`entry` = erster Halt · `repeat` = weiterer Halt · `end` = der Hold ist vorbei),
    `holds` (laufende Zahl), `nextProbeInMs` (die Stille, die sich der Server gerade selbst
    verspricht) und `heldMs` (wie lange diese Pane die Zeile hält). Genau eine `end`-Zeile schließt
    einen Hold — beim Zustellen, bei einem Paste, der nicht mehr vorab verweigert wurde, oder wenn
    die Zeile terminal wurde (`subject-gone`, `receiver-gone`, gepruned).
  - **Ein übersprungener Tick schreibt NICHTS**: kein Send, kein State-Save, keine Trail-Zeile. Der
    Report-Pfad nennt seinen Retry-Zeitpunkt zusätzlich im vorhandenen `recovery.reason`
    („… (hold N, next probe in Xms)", relativ zu `recovery.updatedAt`); ein neues Feld dafür gibt
    es nicht.
- **Ein Abo, das du nicht selbst gemacht hast: der terminale Land einer Lane deines Programs.** Landet
  irgendwer — Owner ⏏, Owner ⏫, ein Confirm — eine Lane, deren Task zu einem aktiven Program mit
  GEBUNDENER, lebender MAIN gehört, armt der Server dieser MAIN im letzten Moment vor dem Teardown
  genau den merge-Watch, den sie selbst gemacht hätte (`server.ts#armProgramMainLandWatch`), und
  `mintMergeEvents` gibt ihn sofort aus. Es ist dasselbe merge-terminal-Event wie sonst, occupant-
  gebunden (Slot + openedAt + sessionId), über dieselbe Transportschiene. GENAU EINES: ist bereits ein
  passender Watch armed, wird nichts daneben gearmt; ein fremdes Program, ein recycelter/nachgefolgter
  MAIN-Slot und eine Lane ohne Program bekommen NICHTS; ist das Zustellbudget der MAIN voll, wird
  nichts gearmt und die Stille steht als `program_main_land_event_skipped` auf dem Trail. Grund:
  bis 2026-08-29 erfuhr eine MAIN, deren eigene Land-Tür zu war, von einem Owner-Land gar nichts und
  blieb auf veralteter Ausführungswahrheit stehen (Program f99e9354, Task 8e91fdc9).
- **`by` einer Deploy-Zeile hat drei Werte** (`deploys.jsonl`, `GET /api/deploys`, das Subjekt von
  `{kind:"deploy", deployId}`): `owner` und `steward` schreibt der Verb, `unattributed` nur der Boot
  selbst, wenn srv ohne Deploy-Marker auf einem anderen `bootHead` hochkommt als dem der jüngsten
  Zeile — ein Neustart außerhalb von `POST /api/deploy`, mit `ok:null`, `target:null` und genau
  einer Zeile je neuem Head (`server.ts#recordUnattributedBoot`).


### job — `{kind:"job", target:"<jobId>"}` (Dual-Host S2, R5)

Die Art für einen **Remote-Command-Job** (`POST /api/self/jobs`, unten) auf derselben Route. Subjekt
ist ein JOB, nicht ein Slot: `target` ist die 12-Hex-Job-Id, gespeichert wird sie als `jobId` — ein
Slot-`target` ist eine Zahl, und zwei Bedeutungen auf einem Feld sind der Weg, wie ein Watch über das
falsche Subjekt feuert.

```
curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"kind":"job","target":"<jobId>","idleSec":0}' \
  http://<fleet-host>:<port>/api/self/watch
```

- Feuert **genau einmal**, beim Verdikt, und **dreiwertig** — dieselbe geteilte Klassifikation, die
  jedes Remote-Ergebnis benutzt (`server.ts#remoteVerdictOf`): exit 0 = `green`, exit ≠ 0 = `red`,
  kein Exit-Code / 126 / 127 / `VERIFY_SKIP_EXIT` = `unknown` mit `reason`. Ein Timeout ist ein
  `unknown`, nie ein Rot.
- **Level-getriggert** wie `merge` und `audit`: ein Abo NACH dem Verdikt feuert sofort aus dem
  persistierten Fakt. Und jeder Ausgang produziert einen: läuft die Claim ab oder stirbt die
  anbietende Session, setzt der Sweep selbst ein `unknown`-Verdikt — ein Job kann nicht enden, ohne
  dass der Watch etwas zu sagen hat.
- Die Nachricht nennt `result`, `cmd`, den Exit-Code und die **Artefakt-Zeilen** (Pfad, sha256, Bytes,
  die ersten acht namentlich) — und sagt ausdrücklich, dass die Dateien im Klon gehasht und **nicht
  hochgeladen** wurden.
- Ein zweites Abo auf denselben Job gibt den ersten Watch zurueck (`existing:true`) — solange er
  ARMED ist. Ein SPENT Watch wird nie als `existing` geliefert: er hat seinen Satz schon gesagt, und
  ein neues Abo danach ist eine neue Frage, die der Level-Trigger sofort beantwortet.
- Ablehnungen: `target must be a 12-character command job id` (400) ·
  `no such command job — it was never offered, or it has been evicted` (409, das Register hält
  `COMMAND_JOB_KEEP` = 20 settled Zeilen).
- **Die Nicht-Lane-Regel gilt unverändert.** Diese Art fügt der Route eine `kind` hinzu, keinen
  Prinzipal: eine Lane bekommt weiter 409 `a lane may not subscribe`. Das akzeptierte Verdikt ihres
  eigenen Command-Jobs erhält sie automatisch ohne Watch über die bestehende FleetEvent-Rail
  (§jobs).

## succeed / retire — `POST /api/self/succeed`, `POST /api/self/retire`

**`POST /api/self/succeed` — der Ausgang einer MAIN-Session.** Welche Übergabe verlangt wird, hängt an der
Schiene (`server.ts#handleSelfSucceed`): eine ungebundene Session (Orchestrator, Controller, Legacy-MAIN)
schreibt seit e3e5084a einen **Linien-Record** (unten) und braucht KEINEN
`HANDOFF.md`-Commit mehr; eine Standard-Program-MAIN übergibt ihren Program-Record (§Program-MAIN) —
bindet sie mehrere Programs, die Records ALLER, an dieselbe Nachfolgerin (§Bindung, Antwort
`companions`); nur der Game-Maker behält den frischen, sauberen `HANDOFF.md`-Commit mit seinem
Checkpoint (und folgt nie im Verbund mit anderen Programs: 409 mit Namen). Dann:

```
curl -X POST http://<fleet-host>:<port>/api/self/succeed \
  -H "content-type: application/json" \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  -d '{"intent":"Absicht, Korrekturen, Reihenfolge — höchstens 10 000 Zeichen"}'
```

`label` im Body benennt die Nachfolgerin, ohne `label` erbt sie das der Vorgängerin. Ein Rollen-Label
wird dabei nicht vergeben (seit 2026-10-19, bau/ohne-owner-token Schnitt 0):
- Ein **Orchestrator-Label** (🎛 oder „orchestrator“, `server.ts#isOrchestratorLabel`) gibt nur eine
  Session weiter, die selbst eines trägt. Jede andere Nicht-Lane-Session bekommt 409. Das Label macht die
  Orchestratorin (`#orchestratorLabelHolders`).
- Das **Steward-Label** `⚙ steward` gibt keine Session weiter, auch keine Lane: 409. Es allein exportiert den
  Steward-Token (`#ensureSlot`).

In beide Rollen setzt der Owner per `POST /api/slots/:id/rename`.

**Die Linie bleibt auf ihrem Slot (seit 2026-09-22, `server.ts#respawnInPlace`; Owner 2026-09-21: Mit dem Band soll
die Session einfach auf ihrem Slot bleiben).** Jede Schiene — generisch,
Program-MAIN, wie seit 2026-09-12 die Lane — beendet die Vorgängerin (`handoff`) und öffnet die
Nachfolgerin AUF DEMSELBEN Slot, im selben cwd, mit Modell/Harness der Vorgängerin: gleicher Slot, neues
`openedAt`, neues Token. Es gibt keine Grace-Frist mehr, in der beide leben, und „kein freier Slot" ist kein
Ablehnungsgrund mehr. Der Preis ist die Überlappung: alles, was die Nachfolge braucht — Brief, Plan,
Handover-Erfassung, Linien-Entwurf — wird gebaut, SOLANGE die Vorgängerin noch steht; jede Ablehnung bis
dahin lässt sie stehen. Nach dem Open wandert die Bindung (Linien-Record, `Program.main`)
sofort auf die Nachfolgerin, erst danach laufen Boot-Grace, Delivery-Gate, Readiness und der Brief.
Scheitert die Zustellung, bleibt die Nachfolgerin gebunden stehen (500, `delivered:false`, Audit
`main_succession … brief-undelivered`) — sie wird nie wieder abgeräumt. Scheitert der Respawn selbst nach
dem Kill, bleibt der Slot LEER (nie eine Zeile ohne Pane), die Antwort ist 500 mit `respawned:false`, und
das Audit trägt `main_succession … respawn FAILED` samt Grund und dem cwd zum Wiederöffnen; eine
Program-Bindung ist dann stale und wird per Bootstrap neu gegründet.

**Beide Fälle hinterlassen eine Nachfolge-Schuld (seit 2026-09-22, `server.ts#recordSuccessionDebt`).** Die
Antwort erreicht die Vorgängerin nicht mehr (ihre Pane ist beendet), also hält der Server fest, was noch
geschuldet ist: den Brief, wie er gebaut wurde, und bei gescheitertem Respawn auf der
generischen Schiene den Linien-Record, den die Nachfolge geschrieben hätte. Dazu kommt eine Zeile in der
Owner-Inbox (FleetEvent `succession-debt`, `respawned` true/false), die ein lebender Leser sieht, und bei
gescheitertem Respawn eine Narbe auf der Linie (`lineageHandoverLosses`). Die Antwort nennt die Schuld als
`debt`. Die Owner-Türen dazu:
`GET /api/succession-debts` liest sie, und `POST /api/succession-debts/:id/resend` stellt den gehaltenen Brief
der EXAKTEN Nachfolgerin zu, für die er gebaut wurde (Delivery-Gate + Readiness). Die Zustellung bezahlt die
Schuld und quittiert die Inbox-Zeile; 409, solange der Schirm blockiert, 404 nach der Zahlung. Ein
gescheiterter generischer Respawn wird vom nächsten Owner-`open` desselben Slots im selben cwd adoptiert, aber
nur unter dem Label, das die Nachfolgerin getragen hätte, und nur innerhalb von
`FLEET_SUCCESSION_DEBT_ADOPT_MS` (Default 30 min) nach dem Fehlschlag. Slot und cwd allein sind keine Linie,
denn die meisten MAINs sitzen im selben Haupt-Checkout. Der gehaltene Record wird an die neue Besetzung
adressiert (die Linie zeigt eine Session mehr), und danach kann der Brief nachgesendet werden. Eine Schuld,
die niemand mehr bezahlen kann, wird als verwaist erledigt: die Inbox-Zeile wird quittiert, und das Audit
`succession_debt … settled as orphaned` nennt den Grund. Das trifft eine Nachfolgerin, die nicht mehr
steht, eine generische Linie nach dem Fenster, ein re-gegründetes oder inaktives Program. Ein Program-MAIN re-gründet über den Bootstrap, denn der Program-Record trägt
seine Zeilen. Solange eine Nachfolge oder Gründung läuft, verweigert `POST /api/deploy` den srv-Restart
(`server.ts#deployBlocker`). Genauso bricht eine Nachfolge ab, deren Vorgängerin gerade von einem anderen
Akt beendet oder neu gestartet wird: 409, nichts wird wieder geöffnet. `carry` ist optional und auf 500 Zeichen
begrenzt; darüber ist es 400 mit Länge und Deckel, nichts endet und nichts wird gekürzt (seit 2026-10-11,
vorher schnitt die Tür still ab). Es ist ein unpersistierter Prompt-Satz, kein Transfer. **`model` und `effort` sind optional (seit 2026-09-02):**
abwesend = wörtliche Vererbung aus dem Datensatz der Vorgängerin; vorhanden = der Nachfolger wird darauf
geöffnet, validiert exakt wie `open`/`dispatch` gegen die geerbte Harness (`MODEL_RE` bzw.
`HARNESS_MODEL_RE`, dazu das Register — §model —, Effort aus `effortLevels` des Adapters), ungültig = 400 und KEIN Slot geöffnet;
ein vorhandenes `null`/`""` löscht (Modell → Fleet-Default, Effort → kein Flag). Die Harness selbst ist
nicht überschreibbar. Gilt für beide MAIN-Nachfolge-Pfade (generisch, Program-MAIN). Der Anlass:
eine MAIN, die per `/model` in der Pane gewechselt hat, bekam ihren Nachfolger auf dem Spawn-Wert des
Datensatzes — den korrigiert für einen LEBENDEN Slot die Owner-Route unten (§model). `POST /api/self/retire`
räumt den eigenen Slot sofort, ohne Nachfolgerin. Während `succeed` läuft, antwortet `retire` für exakt
diese Session 409; nach dem In-Place-Respawn ist ihr Token tot (401). `succeed` hält ab
Request-Eintritt `{slot, openedAt, cwd, selfToken}` fest und prüft diese Identität nach dem Git-Handoff-
Await und unmittelbar vor dem Kill erneut; Owner-Kill/Recycling bleibt erlaubt, kann den alten Request aber
nicht auf die generische Nachfolge umlenken. Nur beim Game-Maker verweigert ein fehlender frischer sauberer
Handoff mit 409, und die Vorgängerin bleibt stehen.

**Die Schritte des Gründungsbriefs gehören dem Repo der Nachfolgerin (`server.ts#successionInitSteps`, seit
2026-09-14).** Die Kopfzeilen sagen in Worten (seit 2026-10-17, `server/succession.ts#handoverLines`), welche
Wachen und Wiederholungen Fleet gleich wieder scharf stellt, welche nicht und warum, was ungelesen blieb und ob
die Vorgängerin aufgeschrieben hat, was sie vorhatte; darunter „Beginne exakt in dieser Reihenfolge:“. Liegt im cwd eine getrackte, nicht leere `.fleet/init.md`, stehen deren Zeilen dort
wörtlich; über 2 000 Zeichen wird abgeschnitten, und eine Zeile nennt Deckel und volle Länge. Eine
ungetrackte oder leere Datei gilt als fehlend. Fehlt sie, gibt es einen neutralen Einstieg: `lineage.record`,
dann der oberste Abschnitt von `HANDOFF.md`, dann `README.md` bzw. `AGENTS.md`, beides „falls vorhanden“.
Er nennt kein Skript und kein Fleet-Board. Anlass war Slot 14 in `~/[privates Owner-Repo]` am 2026-09-13: Der
Brief schickte die Nachfolgerin zu `./state.sh` und `./register.sh`, die es dort nicht gibt. claude-fleet
trägt seine vier Schritte in `.fleet/init.md`. Die `carry`-Zeile bleibt, wie sie war. Program-MAIN haben eigene Briefe; für sie gilt dieser Absatz nicht.

### Der Linien-Record — `GET /api/self` → `lineage` (seit e3e5084a)

Eine **Linie** ist eine stabile ID je Rolle: `Slot.lineageId`, geprägt von der ersten
generischen Nachfolge, geerbt von jeder Nachfolgerin (für eine Program-MAIN ist die Linie die Program-ID,
und sie bekommt keinen Linien-Record). Jede Nachfolge schreibt EINEN Record
(`server/types.ts#LineageHandover`), persistiert in `fleet.json` unter `lineageHandovers`:

- `from` / `to` als `{slot, openedAt}` — die zwei Belegungen, nicht die Slotnummern;
- `obligations[]` — **IDs, und bei Watch und Auto ein typisiertes Ziel**: `{kind: watch|auto|inbox|report, id, owedBy: "slot N@openedAt", reArm}`.
  Gemessen wird, was mit der Vorgängerin stirbt: armierte Watches und Autos, unquittierte FleetEvents
  (`inbox`), unentschiedene an sie adressierte Reports. Seit 2026-10-17 (Mangel 100) setzt Fleet jede Watch
  und jedes Auto mit Ziel bei der Nachfolgerin neu, durch dieselbe Tür und nach ihrem Gründungsbrief
  (`server.ts#rearmLineObligations`); danach trägt die Pflicht `rearmed: <neue ID>` oder `notRearmed: <Grund>`.
  Ereignisse und Reports bleiben Lese-Pflichten. `reArm` nennt die Tür
  (`null`, wo keine Nachfolger-Tür existiert). Der Loader ist geschlossen: ein Obligation-Objekt mit einem
  unbekannten Feld (etwa einem kopierten Text) macht den ganzen Record unlesbar — ein Body passt strukturell
  nicht hinein;
- **eine Watch nennt zusätzlich ihr Ziel** (seit 2026-09-15, `server/types.ts#LineageWatchTarget`), weil
  `server.ts#dropWatchesFor` die Watch-Zeile mit der Vorgängerin löscht und die ID danach auf nichts
  zeigt: `target` ist `{kind: lane|merge, target, targetCwd, targetBranch}`, `{kind: audit, repo, mainAfter}`,
  seit 2026-10-17 auch `{kind: deploy, deployId}` und `{kind: job, jobId}` — dieselben Identitätsfelder, die
  `server.ts#captureProgramHandover` im `detail` bewahrt —, seit demselben Tag mit `idleSec` und `delivery`
  (beide oder keins; ohne sie nimmt der Body die Defaults der Tür). Daraus baut Fleet den
  `POST /api/self/watch`-Body; `targetCwd`/`targetBranch` sagen, ob Slot `target` noch dieselbe Lane ist
  (sonst `notRearmed`). `target: null` = eine Watch-Art ohne typisiertes Ziel. Ein Record ohne `target` (vor 2026-09-15 geschrieben)
  bleibt lesbar und wird so ausgeliefert, wie er steht; fehlend heißt dort NICHT `null`. Der Loader
  prüft das Ziel feldgenau: genau diese Schlüssel je Art, Slotnummer, absoluter Pfad ohne Steuerzeichen,
  Branch nach `git check-ref-format`, `mainAfter` als volle Objekt-ID; `target` an einer Nicht-Watch,
  ein fremdes Feld im Ziel oder ein Wert, der die Form seines Feldes verfehlt (etwa Prosa statt
  Objekt-ID), macht den Record unlesbar. Geprüft wird die Form, nicht die Bedeutung: ein Pfad darf
  Leerzeichen tragen. Es ist ein geschlossenes Zielobjekt, kein Freitext;
- **ein Auto nennt zusätzlich seinen Re-Arm-Body** (seit 2026-10-09, `server/types.ts#LineageAutoTarget`):
  `target` ist genau `{text, everySec, idleSec, runsLeft}`, seit 2026-10-17 dazu `nextAt`, `enabled` und
  `perpetual` (alle drei oder keins: eine Erinnerung behält ihren Zeitpunkt, ein angehaltenes Auto bleibt
  aus), der Text VOLLSTÄNDIG (Deckel wie
  `POST /api/self/autos`, 10 000 Zeichen). Anlass: die Nachfolge der Orchestratorin am 2026-10-09 trug
  sechs Autos nur per ID; die Auto-Zeilen sterben mit der Vorgängerin, und die Tür verweigert einen
  Body ohne Text — alle sechs waren verloren. Daraus baut die Nachfolgerin `{text, everySec, idleSec,
  runs}` bzw. `{text, inSec, idleSec}` für einen One-Shot (`everySec: null`); `runsLeft: 0` = ein
  verbrauchtes Auto, gesagt statt weggelassen. `target: null` = eine Altzeile, deren Felder der Loader
  verweigern würde (`server.ts#lineageAutoTarget` prüft mit demselben Validator, statt die Nachfolge
  zu verweigern). Der Body steht NUR im typisierten Ziel: ein Feld wie `text` direkt am
  Obligation-Objekt macht den Record weiter unlesbar;
- `intent` (höchstens 10 000 Zeichen und 20 000 Bytes — die Paste-Grenze zählt Bytes) ODER `pointer` (`pfad.md#anker`, ein getrackter, sauberer, datierter
  Abschnitt, `YYYY-MM-DD` in Pfad oder Anker) — **genau ein Übergabekanal**. Beides = 409, einer davon
  neben `carry` = 409; `intent` über dem Deckel = 400 mit dem Deckel im Text; undatierter/fehlgeformter
  Pointer = 400; Pointer auf uncommittete Datei = 409. Lane- und Program-MAIN-Schiene verweigern
  `intent`/`pointer` mit 409 (ihr Kanal ist der `handoff`-Report bzw. der Program-Record);
- `supersededBy` — `null`, bis die Linie weiterzieht; dann trägt der Record, der die Rolle an die
  Vorgängerin gab, die Belegung der Nachfolgerin. Da die Linie seit dem In-Place-Respawn auf EINEM Slot
  bleibt, unterscheiden `from`/`to` die Belegungen allein über `openedAt`.

Die Nachfolgerin liest `GET /api/self` → `lineage: {lineageId, state, record, handoverLost, losses, records}`
(`null` = diese Session hält keine Linie). `state: "lost"` heißt: kein an diese Belegung adressierter Record
ist lesbar — ein vom Loader abgewiesener Record hinterlässt eine Narbe (`lineageHandoverLosses`), und genau
die steht in `handoverLost`; es heißt NIE „nichts geschuldet". Der Record wird unmittelbar nach dem
In-Place-Open geschrieben, VOR der Brief-Zustellung — die Vorgängerin ist dann schon beendet, und ein Record,
der auf den Brief wartete, fehlte der Nachfolgerin bei jedem Zustellfehler; vorher wird der Entwurf
gegen den eigenen Loader geprüft, und ein unlesbarer Entwurf verweigert die Nachfolge, bevor die Vorgängerin
endet. Scheitert der Respawn, entsteht kein Record — keiner behauptet eine Nachfolgerin, die es nicht gibt. Behalten werden je Linie die fünf jüngsten Records (gekürzt wird nur ein bereits abgelöster).
`HANDOFF.md` ist für diese Schienen Historie, kein Gate.

**Eine LANE succeedet auch — seit 2026-09-12, und auf einer eigenen Schiene** (`server.ts#succeedLane`).
Vorher war das eine 409 („a lane lands — it does not migrate"); gemessen wurde, warum diese Antwort falsch
war: Slot 7 endete am 2026-09-12 bei 48,7 % von 1M (Zweierwelle, ein roter Vorschaulauf, drei Reparaturen,
111 Suite-Wrapper- und 49 FAIL-Zeilen im Pane-Stream) — eine Lane, die zu voll ist, um gut zu arbeiten, ist
in der Regel auch zu voll, um sauber zu landen, und „dann lande eben" hieß: wirf den halbfertigen Schnitt
weg. Die Nachfolgerin ist deshalb **keine neue Lane**, sondern eine frische Session auf DEMSELBEN Worktree,
Branch, Slot, mit denselben Queue-Zeilen und demselben Program; Modell/Effort erbt sie wie oben, ein
Body-Override ist erlaubt. Es landet nichts, es wird nichts abgerissen.

- **Vorbedingung ist ein SAUBERER Baum, und sie ist hart:** `git status --porcelain` muss leer sein
  (untracked eingeschlossen), sonst 409 mit den ersten 20 Statuszeilen im Feld `status`. Der Nachfolger
  erbt den BRANCH — alles Uncommittete ist schlicht verloren, ein Staffelstab ohne Commit ist kein
  Staffelstab. Ein laufender Merge auf diesem Slot ist ebenfalls 409.
- **Zwei Türen sind seit 2026-09-18 vorher zu passieren (bc1d7866, MAIN-Urteil 2026-09-18), beide
  ein 409 mit benanntem Grund:** (a) der neueste Fleet-Report DIESES Occupants muss `status:
  handoff` tragen — der direkte Schnitt gegen die 89er-Schleife, in der jede Nachfolgerin einem
  `complete` folgte; die Regelbuch-Reihenfolge (commit, handoff-Report, succeed) bleibt intakt.
  Ist der neueste Report `complete`, nennt der 409 seit 2026-09-21 den eigenen Grund („the work is
  reported done … go idle and let the MAIN decide") — fertige Arbeit braucht keinen Staffelstab.
  (b) der Deckel `FLEET_LANE_SUCCEED_MAX` — **seit 2026-09-21 Default 0 = aus** (Owner: die
  Nachfolgen selbst nicht begrenzen, höchstens ein weiches Signal; Anlass: Lane f29538f8 nach 5
  Nachfolgen bei 36 % Kontext mitten in der Arbeit gestoppt). Gesetzt bleibt er eine Notbremse:
  so viele Successionen JE Zeile (originId), dann 409 mit Hinweis auf `needs-main` und GENAU EINE
  Owner-Attention (`blocked`, auf die offene Zeile dedupliziert; eine Program-lose Lane bekommt
  nur den 409). Der Zähler liegt außerhalb der Zeile in `fleet.json` (`laneSucceedCounts`) — ein
  Requeue setzt ihn nicht zurück, eine archivierte Zeile nimmt ihn nicht mit.
- **Das weiche Signal:** `FLEET_LANE_SUCCEED_MAX_WARN` (Default 5, 0 = aus). Die Succession, die
  eine Zeile ÜBER diese Zahl hebt (bei 5 also die sechste), läuft durch (200) und öffnet danach
  genau eine Attention `kind: decision` („lane succession warning … ist der Schnitt zu gross?") im
  Program der Lane — sie blockiert nichts. Genau eine je Zeile ergibt sich aus dem monotonen
  Zähler (feuert beim Übergang, kein zweites Register). Eine Program-lose Lane hat keine Inbox,
  gegen die der Server eine Attention führen kann: sie bekommt KEINE Notiz, nur den Zähler
  (`laneSucceedCounts`, sichtbar in den succession facts) — benannte Grenze, nicht Versehen.
- **Der erste Prompt der Nachfolgerin** ist servergebaut und trägt: den Auftrag im Wortlaut (`brief ?? text`
  je Zeile, bei einer Welle alle Zeilen in der Sensor-Reihenfolge), `git log --oneline <base>..HEAD`, den
  Beleg, dass der Baum sauber ist, den Text des letzten `handoff`-Reports DIESES Occupants, den
  WAHREN Grund der Übergabe (Kontext-Schwelle, wenn der Server diese Session selbst gemahnt hat;
  sonst der Verweis auf den handoff-Report, der zwischen MAIN-Auftrag und Lane-Entscheid
  unterscheidet) und die letzte Entscheidung der MAIN zu dieser Zeile (neuestes `decision` auf
  einem Fleet-Report der Zeile: Disposition + Grund wörtlich; ohne Entscheidung deren benannte
  Absenz statt der alten Festsätze `Kontext voll` und `Auftrag unverändert`) — und denselben
  Footer wie die Gründung (`server.ts#laneExitFooter`), dessen Übergabe-Satz an der Harness hängt:
  eine Codex-Lane kompaktiert sich selbst und bekommt keinen succeed-Hinweis.
- **`carry` ist auf dieser Schiene 409**, nicht ignoriert: der `handoff`-Report IST der eine Übergabekanal
  (§fleet-report). Zwei Kanäle könnten einander widersprechen, ohne dass jemand sagen kann, welchem die
  Nachfolgerin gefolgt ist.
- **`POST /api/self/retire` bleibt für eine Lane 409.** Retire würde die Session beenden und die committete
  Arbeit als verwaisten Worktree zurücklassen; dort hat eine Lane weiterhin genau einen Ausgang.
- **Zählung:** `Slot.laneSuccessions` (persistiert) zählt die Übergaben, und die Outcome-Zeile trägt sie als
  `successions: n` — nur wenn n > 0. Sie ist das einzige Feld dort, das sagen kann, dass eine Lane über
  mehrere Sessions lief: `sessionMs` misst nur die LETZTE.
- **Der Anstoß kommt vom Server, nicht aus dem Bauch der Lane:** `tickMigrate` nudget seit demselben Schnitt
  auch Lanes, mit eigener Schwelle (ab Werk 37 %, `FLEET_LANE_MIGRATE_PCT` verschiebt sie, 0 = aus) und eigenem Ausgang.
  `FLEET_MIGRATE_PCT` bleibt der Hauptschalter — ist er 0, wird der Timer gar nicht registriert und keine
  der beiden Schienen feuert. Live ist er 0, also ist die Schiene ARMIERBAR, nicht armiert.
  `migrate-nudge` ist eine sofortige Zustellung: nach den bestehenden Zustell-Gates wartet der
  Kontext-Hinweis auf keiner Schiene auf `FLEET_DELIVERY_BUNDLE_SEC`.
- **Beide Schienen sind claude-only (seit 2026-09-13):** `tickMigrate` überspringt jeden Slot, dessen
  Harness nicht claude ist, bevor es den Füllstand liest — Codex kompaktiert selbst, und das
  Übergabeband gilt nur für claude. Seit K9 S3 gibt es EINEN Hinweis-Text (`server/succession.ts#hintText`)
  statt drei je Schiene: Füllstand, Schwelle und Obergrenze, „Fleet übergibt nicht selbst, du wählst den
  Punkt“, dann die Bitte um die stehende Übergabe (`POST /api/self/handover`) und `POST /api/self/succeed`.
  Nur der Ausgang einer Lane ist ein anderer (commit, `handoff`-Report, `succeed`).
- **Dieselben vier Zahlen sind seit 2026-09-20 LESBAR, nicht nur wirksam:** `GET /api/slots/:id/brief`
  trägt `succession` (`server.ts#successionFacts`, nur lesend), und die rechte Spalte zeichnet sie
  als vier Label/Wert-Zeilen im Kopf: Füllstand (`contextFill`; `null` = nicht messbar, NIE 0 %),
  die WIRKSAME Schwelle samt zugestelltem Stups, die Schiene und die wievielte Session der Linie
  gegen den Deckel (`taken`/`cap` sind `null`, wo kein Deckel existiert — eine handgeöffnete Lane
  hat keine Zeile). `thresholdPct: null` kommt IMMER mit `thresholdOff`: `steward` · `waiting` ·
  `unpinned` · `harness` · `fleet` (Hauptschalter) · `rail` (die Env ihrer Art steht auf 0) ·
  `session` (der Owner hat die Übergabe für diese Session ausgestellt, eigener Wert 0, K9 S3c) — in genau
  der Reihenfolge, in der `tickMigrate` seine Tore anlegt, damit die ROHE Env-Zahl nirgends als Schwelle
  erscheint, die nicht feuern kann. Die Stups-Zahl ist prozesslokal (`server/succession.ts#HintLedger`): nach einem Neustart steht
  dort 0, während das Prompt-Ledger den Stups behält. Gemessen in `e2e/watch.ts` an derselben
  Fixture, an der der Tick selbst gemessen wird.
- **Schwelle je Art Session (K9 S3, `server/succession.ts#thresholdOf`, docs/neuaufbau/befunde/07-nachfolge.md
  §4):** Jede Art hat eine Basis und eine Obergrenze: Orchestratorin 45/50, Program-MAIN, Bau-Session und
  jede andere Session 40/45, Lane 37/42. `FLEET_MIGRATE_PCT` verschiebt die Basis aller Nicht-Lanes außer der
  Orchestratorin, `FLEET_LANE_MIGRATE_PCT` die der Lane; ein eigener Wert der Session ist ihre Basis; die
  Obergrenze liegt immer 5 darüber. An der Basis kommt der Hinweis, auch mitten in der Arbeit (kein Ruhe-Tor:
  Claude Code reiht einen Prompt während eines Turns ein). Zwischen Basis und Obergrenze kommt bei warmem
  Cache nur dieser eine; an der Obergrenze oder bei kaltem Cache über der Basis ist die Handlung fällig (ab
  Werk eine neue Session, unten), und bei „nur Hinweis“ kommt ein weiterer Hinweis, höchstens drei je Gespräch,
  15 min auseinander. Die succession facts tragen
  `kind`, `capPct` und `thresholdFrom` (`session` | `env` | `fleet`). **`GET /api/self` → `context`**
  nennt dasselbe für die Session selbst: `{fill: {pct, usedTokens, windowTokens} | null, kind, basePct,
  capPct, from, off, hint, choice, cache}` (`basePct`/`capPct` sind `null`, solange `off` einen Grund nennt).
- **Die Wahl an der Schwelle (K9 S3b, `server/succession.ts#actDecision`):** `PATCH /api/slots/:id/handover`
  nimmt `atThreshold`: `null` (der Fleet-Wert, wird nicht gespeichert), `hint`, `compact` oder `succeed`; eine
  Lane nimmt nur `hint` oder `compact` (`succeed` = 409 `lane-succeed`, sie gibt mit ihrem handoff-Report
  weiter), anderes = 400 `bad-at-threshold`. **Der Fleet-Wert ist seit 18.10. `hint` für jede Art**
  (`server/succession.ts#fleetChoiceOf`; Owner 07.08.: Die Übergabe soll ganz am Ende die Session selbst machen;
  18.10. Z132: Ja auf die Frage, ob Fleet bis zum Umbau nur noch anstoßen und keine Session mehr selbst ersetzen soll).
  Fleet ersetzt eine Session nur, wenn sie oder der Owner `succeed` (oder `compact`) ausdrücklich wählt; vorher war
  der Fleet-Wert seit K9 S3b-2 `succeed` außer für die Lane. **Claude Codes eigene Kompaktierung** ist beim Start nur
  dann aus, wenn Fleet an der Obergrenze selbst handelt (Schwelle > 0 und Wahl `succeed`/`compact`,
  `server/succession.ts#autoCompactOff`); bei `hint` bleibt sie der Rückfall. Gelesen wird das beim Start: Eine
  laufende Session behält ihre Startzeile, und eine Nachfolgerin startet auf dem Fleet-Wert, weil die Einstellung
  ihrer Linie erst nach dem Start auf sie übergeht. Die neue Session nimmt die stehende Übergabe, wenn eine steht, sonst den
  Fleet-Nachfolge-Brief mit dem Ende der Unterhaltung (`freshSuccessionAppendix`). Ist die Handlung fällig (Obergrenze, kalter
  Cache, oder „kurz vor kalt“: ab 10 min vor dem Ende der Cache-Stufe, `cacheCooling`, vor Claudes eigener
  Leerlauf-Kompaktierung nach 53 min; nicht, solange der Warmhalte-Schalter der Session an ist — dann kommt
  der Warm-Turn), handelt Fleet nur an einer RUHENDEN Session
  (`server.ts#thresholdResting`: das Ruhe-Tor der Owner-Tür, der Live-Turn weder `working` noch `asking`,
  nichts in Claudes Warteschlange) und erst nach dem Hinweis, der die Handlung nennt (außer `nudge: false`):
  `compact` tippt `/compact` ohne Zustell-Kopf (Pfad `threshold-compact`), `succeed` geht durch die Owner-Tür
  ohne Turn an die Vorgängerin (`handleOwnerSucceed` mit `stillWanted`; Audit `main_succession`
  „threshold-triggered“; ihr Brief sagt `VON FLEET AUSGELÖST`, der des Owner-Knopfs `VOM OWNER AUSGELÖST`). Der
  Hinweis bei `succeed` bittet die Session, selbst weiterzugeben (stehende Übergabe, dann am Ende ihres Schritts
  `POST /api/self/succeed`); Fleets neue Session ist der Rückfall (Owner 18.10.). Je Gespräch eine Handlung je 15 min, Audit `threshold_act`. Die succession facts
  tragen `atThreshold` (die wirksame Wahl), `fleetChoice` (der Fleet-Wert dieser Session), `choices` und
  `act {at, act, outcome}`.
- **Schwelle und Hinweis je Session setzt der Owner** (Owner-Route, seit 2026-10-06, die Übergabe-Zeile
  der rechten Spalte): `GET /api/slots/:id/handover` antwortet `{slot, openedAt, setting, step, min, max,
  succession}`; `PATCH` mit `{expectedOpenedAt, thresholdPct?, nudge?}` setzt für GENAU diese Belegung eine
  eigene Schwelle (Vielfaches von 5 zwischen 5 und 95, `0` = „Aus“: weder Hinweis noch Handlung, `off: session`;
  `null` = zurück auf den Wert ihrer Art; das Popover bietet 25–70 und „Aus“) und
  ob `tickMigrate` ihr den Hinweis überhaupt schreibt (`nudge: false` = nie). Der Env-Wert
  (`FLEET_MIGRATE_PCT` / `FLEET_LANE_MIGRATE_PCT`) bleibt der Default und der Hauptschalter bleibt
  `FLEET_MIGRATE_PCT`; die succession facts tragen dazu `defaultPct`, `pctFrom` (`session` | `fleet`),
  `nudgeOn` und `sessionPct` (der gesetzte eigene Wert, auch solange ein Tor `thresholdPct` auf `null`
  hält), und `thresholdPct` ist schon der wirksame Wert. Gespeichert wird in `Slot.handover`
  (`server/types.ts#HandoverSetting`), in fleet.json mit seiner Belegung. Die Einstellung gehört der
  LINIE auf dem Slot: jede Nachfolge im selben Slot trägt sie unverändert zur Nachfolgerin — Owner-Tür
  (`server.ts#handleOwnerSucceed`), Self-Tür auf jeder Schiene und der
  Harness-Wechsel einer Lane (`server/succession.ts`, gesetzt in `server.ts#respawnInPlace` und
  `server.ts#restartLaneSession`); nur ein frisches Öffnen beginnt auf den Fleet-Werten. Fleet-Werte
  selbst sind keine Einstellung: `null` + Hinweis an + keepCache `null` speichert nichts. Ablehnungen: jede
  Self-Credential (Header oder Bearer) 401 wie an jeder Owner-Route, ein Wert außerhalb der 5er-Schritte
  (außer 0) oder vom falschen Typ 400 (`bad-threshold`, `bad-nudge`, `bad-keep-cache`, `bad-keep-cache-idle`,
  `nothing-to-set`), eine andere Belegung 409 `occupant-changed`, ein Slot ohne Session 409 `not-active`,
  ein Nicht-claude-Harness 409 `harness` (das Band gilt nur für claude), ein unbekannter Slot 404.
  Gemessen in `e2e/self-token.ts`.
- **keepCache — den Prompt-Cache warm halten, bevor er abläuft** (seit 2026-10-08; ein Schalter seit
  K9 S2, 2026-10-13, Owner 13.10.: Das Cache-Warmhalten soll sich einstellen lassen):
  dieselbe `PATCH`-Route nimmt `keepCache` (`true` · `false` · `null` = der Fleet-Wert für die Art Session)
  und `keepCacheIdleMin` (Vielfaches von 5 zwischen 5 und 55, Default 50 — unter der gemessenen
  Lebensdauer von 60 min, `docs/messungen/2026-10-07-cache-lebensdauer-nachfolge.md`); `GET`/`PATCH`
  antworten dazu `keepCacheIdle {step, min, max, default, lifetimeMin}`. Der Fleet-Wert
  (`server.ts#keepCacheFleetOn`) ist **an** für eine claude-Program-MAIN mit lebender Bindung und die
  Orchestratorin (der eine Slot, auf den die Rollenadresse `orchestrator` auflöst; Owner 10.10.), **aus**
  für jede andere Session. Eine Entscheidung (`server/succession.ts#warmDecision`, Tick
  `server.ts#tickKeepCache`): Schalter an, `keepCacheIdleMin` Minuten nach dem letzten Modellaufruf und vor
  60 min ein kurzer Turn („[fleet] Keep the cache warm. Answer with ok only …“, Pfad `cache-warm`), der
  nichts über ihren Stand sagt. Keinen Turn gibt es ausgeschaltet (`off`), schlafend, ohne gelesenen
  Aufruf, bei einer 5-min-Cache-Stufe (`cache-5m`), nach einer Kompaktierung (`compacted`), nach Ablauf
  (`expired` — ein kalter Cache wird nicht gewärmt), über `KEEP_CACHE_WARM_MAX` ohne eigenen Turn
  (`warm-cap`) und über dem Stundendeckel (`hour-cap`, `FLEET_KEEP_WARM_PER_HOUR`, Default 2). Bis zum
  Paste wird gefragt, ob der Schalter in derselben Fassung gilt; ein Warm-Turn wird nur in einen als leer
  gelesenen Composer getippt. Einschalten verweigert 409 `steward`, `lane` und `harness` (nur claude hat
  die gemessene Lebensdauer). Die succession facts tragen `keepCache {act, reason, lastUsageAt, dueAt, on,
  from: "session" | "fleet", fleetOn, exempt, idleMin, lifetimeMin, warmTurns, warmMax, last, hourCap,
  warmLastHour}`, dazu `cache {state: "warm" | "kalt" | "kompaktiert" | "unbekannt", lastCallAt, ttlSec,
  coldAt}` (`server/succession.ts#cacheView`) und `compaction {at, trigger, preTokens, postTokens, idle}`
  der Belegung oder `null`. Die Zeile in `GET /api/sessions` trägt `cache {lastCallAt, ttlSec}` (fehlt ohne
  gelesenen Aufruf) und `keepCache {at, act, outcome, n}` (letzter Akt, Warm-Turns seit Boot; fehlt ohne
  Akt). Ein Datensatz mit den zwei Schaltern vom 11.–13.10. (`keepCache` + `warmBound`) liest sich als der
  eine: `keepCache: true` bleibt an, `warmBound: false` ist aus, sonst der Fleet-Wert; `warmBound` im
  `PATCH` setzt nichts mehr. Die Übergabe an der Schwelle ist Schnitt S3. Gemessen in
  `e2e/slots.ts#runKeepCache`.
- **Eine Session in einem Ordner OHNE git ist ein normaler Zustand, kein Lesefehler** (seit 2026-10-02):
  scheitert der git-Teil von `GET /api/slots/:id/brief`, `…/diff`, `/api/steward/slots/:id/brief` oder
  der Gast-Routen `/s/:id/brief` und `/s/:id/diff`, fragt `server.ts#cwdGitState` nach dem GRUND, und
  die Antwort trägt ihn als `git` (`server.ts#cwdGitBody`, weiter Status 400, damit jeder `res.ok`-Leser
  die git-Hälfte abwesend lässt): `none` = der Ordner existiert, hat aber kein Repo — nicht anwendbar;
  `gone` = Ordner weg; `unreadable` = nicht lesbar; `error` = git scheitert in einem Repo (auch ein
  `.git`-Verweis ins Leere). Nur `none` ist normal; die drei anderen bleiben Fehler und gelten NIE als
  „kein git". Zu `none` liefert die Owner-Brief-Route die nicht-git Hälfte weiter (`sessionStart`,
  `setup`, `succession`), der Gast nur `sessionStart`; keine Antwort trägt ein git-Faktum (kein
  `branch`, kein `uncommitted: 0`). Der Gast-Wortlaut nennt nie einen Pfad (gits stderr bleibt beim
  Owner). Der Puls bleibt ohne git-Fakten aus (`renderStewardMessage`, kein Modellturn). Gemessen in
  `e2e/slots.ts` (Owner + Steward, sechs eigene Ordner-Fixtures + inaktiver Slot) und `e2e/share.ts`.
- **Die Linie Session für Session** (Owner-Route, seit 2026-09-21, für das Zieh-Band der Leiste):
  `GET /api/slots/:id/succession` antwortet `{session, taken, cap, past}` — `past` hat genau
  `session - 1` Einträge `{session, startedAt, handedAt, report, ctx}` (`server.ts#successionChain`;
  `ctx` = Kontextstand beim Übergeben aus dem Transkript der Session, sonst `null`). Bei einer Lane
  sind die vergangenen Sessions ihre Sitze auf dem Slot (`Slot.laneSeats`, geschrieben von
  `server.ts#succeedLane`, nicht beschnitten) und ihre `handoff`-Reports (Slot + Branch), bei einer
  Program-MAIN die Lineage-Einträge ihres Programs vor dem gerade gebundenen (`server.ts#programMainLineOf`
  — die Linie einer Program-MAIN ist die Program-ID, sie trägt keinen Linien-Record; `dropped` zählt mit),
  bei jeder anderen MAIN ihre Linien-Records, per Slot + `openedAt` einem Report zugeordnet. Da jede
  Nachfolge in place läuft (§succeed), steht das Band dort, wo der Owner die Linie zuletzt sah. `null` heißt nicht
  aufgezeichnet (Retention, succeed ohne Report), nie nicht passiert. Bewusst NICHT im 2-s-Poll:
  die Leiste fragt einmal je (Slot, Occupant, Session). Gemessen in `e2e/lanes-lifecycle.ts` an der
  echten Staffelstab-Fixture.
- **Eine vergangene Session lesen** (Owner-Route, seit 2026-09-21, das Band zeigt sie in der Pane):
  `GET /api/slots/:id/succession/:n/transcript?after=` antwortet wie `/transcript` (`entries`,
  `total`, `source`) plus `{session, startedAt, handedAt, report, assigned, ctx}`
  (`server.ts#pastTranscript`). Die Identität ist `sessionId` + `cwd`, die die Nachfolge selbst im
  Moment der Übergabe schreibt (Lane: `Slot.laneSeats`; MAIN: `from` des Linien-Records,
  `server/types.ts#LineageSeat`), sonst `worker.sessionId` + `worker.cwd` des `handoff`-Reports.
  Nennt keins von beiden eine Session (ein Record von vor 2026-09-21 kennt nur Slot + `openedAt`;
  ein Harness ohne Session-Kennung schreibt `null`), kommt `assigned: false` mit `reason`
  „Transkript nicht zugeordnet …" — nie die neueste Datei desselben cwd, kein Backfill über
  Zeitfenster. Ein `n`, das keine vergangene Session der Linie ist (0, die laufende, darüber), ist
  404. Ein Program-Lineage-Eintrag nennt die `sessionId`, aber kein cwd: zuerst gilt das Paar des
  `handoff`-Reports, sonst wird die `sessionId` unter dem cwd des Slots gesucht — eine Session-Kennung
  benennt genau ein Gespräch, ein falsches cwd findet also nichts statt eines fremden Transkripts.
  Gemessen in `e2e/lanes-lifecycle.ts` (Staffelstab-Fixture, Sitz, gepflanzte Alt-Linie) und
  `e2e/self-token.ts` (echte MAIN-Nachfolge in place, A→B→C→D auf einem Slot).
- **Native Fragen und ihre Herkunft** (Owner-Route, seit 2026-10-02, Zeile 1e01b4f3 — nur der
  lesende Datenvertrag, die Fragekarte baut eine eigene UI-Zeile): `GET /api/slots/:id/transcript`
  und `GET /api/slots/:id/succession/:n/transcript` tragen zusätzlich `native: {questions, origin,
  binding}` (`server.ts#nativeOf`, Typen in `server/conversation-read.ts`). Ein Claude-Code-
  `AskUserQuestion`-Aufruf bekommt am `tool`-Block `ask` — aus dem ORIGINAL-Input getypt, nie aus
  dem 600-Zeichen-`text`, der unverändert bleibt —: `complete` mit `questions[{question, header,
  multiSelect, options[{label, description}]}]`, `clipped` mit `chars`/`limit` (über `ASK_MAX` =
  20 000 Zeichen, dann ohne eine einzige Frage), `invalid` oder `unsupported` mit `reason` (ein
  ungemessenes Feld wie `preview`/`metadata`). Sein `tool_result` (per `ref` = `tool_use_id`, nur
  wenn der Aufruf in DERSELBEN Datei steht) bekommt `answer` aus dem `toolUseResult` der Zeile:
  `answered` mit `{question, form: "single", option, label}` — Frage per Fragetext, Option per
  Label, nie per Position —, sonst `unsupported` (Mehrfachauswahl, Freitext, Teilantwort,
  Annotationen, Ablehnung ohne strukturiertes Resultat: **UNGEMESSEN**) oder `invalid`.
  Gemessen ist genau ein Original: Claude Code 2.1.286, Single-Select, schon beantwortet.
  Sidechain-Zeilen (Subagenten) und andere Tools werden nicht klassifiziert; Codex und Pi
  antworten `questions: "unsupported"` und typen nichts. `origin` = `{sessionId, occupant, via}`:
  `pinned` (die gepinnte Session des Slots, Occupant = Slot + `openedAt` zu Lesebeginn),
  `newest-file` (adoptierte Pane: Session aus dem Dateinamen, `occupant: null`),
  `succession-record` (vergangene Session: Session und Occupant aus dem Nachfolge-Record — nie das
  `openedAt` des laufenden Records, das `pastTranscript` kopiert; nennt der Record keine Session,
  ist `sessionId: null`), `harness-file` (Codex/Pi, per Identität gefunden). `binding` ist
  `{state: "current"}` NUR für einen Live-Read der eigenen gepinnten Claude-Session, dessen Slot,
  `openedAt` und `sessionId` NACH dem asynchronen Lesen noch dieselben sind
  (`server/conversation-read.ts#transcriptBinding`); sonst `none` mit `reason` (`history` — auch
  bei wieder aufgenommener UUID —, `harness`, `unbound`, `session mismatch`, `occupant
  gone/changed`, `session changed`). Je Aufruf `terminal`: `current` nur bei aktueller Bindung,
  ohne Resultat in der Datei, `complete` und Single-Select (`server/conversation-read.ts#askTerminal`) — ein fehlendes
  Resultat beweist KEIN Warten des Terminals, es ist keine Antworttür. Kein zweiter Scan: Aufrufe
  und Resultat-IDs sammelt derselbe Vorlauf, der schon die `queued_command`-Zeilen sammelt; ein
  inkrementeller Read (`after`) typt Antworten auch, wenn ihr Aufruf vor `after` liegt. Share,
  Steward, Export und Puls übergeben kein `native` und bleiben byte-gleich. Gemessen in
  `e2e/history.ts#runNativeQuestions` (anonyme Sentinel-Fixture in der gemessenen Feldstruktur,
  ungepinnt → gepinnt mit gepflanzter Linie, Share-Gegenprobe) und `e2e/history.ts#runForeignConversations`.
- **Ein gesendeter Drop als Bild** (Owner-Route, seit 2026-10-03, Zeile 7d9c5394): `GET
  /api/slots/:id/drop?path=<abs>` liefert die Bytes hinter einer `attached: <path> — read it`-Zeile
  (`server.ts#dropMention`), damit die Chat-Blase das Bild zeigt (`src/client.ts#dropStrip`). Kein
  Dateileser: `path` muss GLEICH `<Zustandsordner>/drops/<Schlüssel des cwd>/<Name aus dem Upload>` sein
  (`server/drops.ts#dropsDirOf`, `server.ts#DROP_NAME_RE`) oder, für die Zeile eines älteren Servers,
  `<realpath(cwd)>/drops/<Name>` (gelesen aus dem neuen Ordner, sonst dem alten), sonst 400/404 vor jedem
  Lesen; ein Symlink im Ordner ist 404;
  ausgeliefert wird nur, was die Bytes als PNG/JPEG/GIF/WebP ausweisen (`server.ts#dropRasterType`,
  sonst 415 — SVG und HEIC nie), mit `nosniff`. Nach dem Lesen wird der Occupant neu geprüft (409).
  Owner-Cookie, kein Token in der URL; ein Share-Gast bekommt 401, die Share-API hat kein Gegenstück.
  Gemessen in `e2e/drops.ts#run` (echte Lane, Gegenproben, Share-Gast desselben Slots) und
  `e2e/drops.ts#runDropChatDom` (Chromium-DOM 1200/390 gegen Fixtures).
- **Die WARTESCHLANGE am Suite-Mutex ist seit 2026-09-20 dieselbe Frage wie der Lock:** `gate.queue`
  auf `/api/sessions` (`server.ts#suiteQueueView`) liest die Ticket-Verzeichnisse
  `t<n>.<pid>` unter `$FLEET_SUITE_LOCK.q`, die `e2e-stage.sh#_st_queue_scan` schreibt — in DEREN
  Reihenfolge (Ticketnummer, bei Gleichstand PID), sodass `position` genau die Zahl ist, die der
  wartende Wrapper über sich selbst druckt. **Nur lesend:** das Reapen gehört den Wrappern, ein Poll
  der ein Ticket entfernte, nähme einem lebenden Contender seinen Platz. Ein Ticket, dessen Prozess
  weg ist (`alive:false`, `dead:"gone"`) oder dessen PID recycelt wurde (`dead:"recycled"`), wird
  GEZEIGT und bekommt `position: 0` — es steht nicht in der Reihe, verschwindet aber auch nicht
  still. Fehlt `queue` ganz, ist das „nicht berichtet", nie „niemand wartet". Gemessen:
  `e2e/verify-queue.ts` §2q, an einem privaten Lock-Verzeichnis — in die echte Schlange zu
  schreiben wäre ein Phantom-Contender vor jeder Suite dieser Maschine.


## handover — die stehende Übergabe und die Owner-Nachfolge (seit 2026-10-07)

Owner 2026-10-06: Rechts soll ein Button eine neue Session beginnen, ohne der alten noch eine neue
Anfrage zu schicken; dafür muss die Session wissen, dass die Übergabe ab einem bestimmten Punkt
feststeht. `POST /api/self/succeed` kostet die Vorgängerin einen letzten Turn, der ihren ganzen Kontext
neu bezahlt; ↻ restart setzt dieselbe Unterhaltung fort. Zwei Türen schließen die Lücke:

- **`POST /api/self/handover`** (self-token) — `{"intent": "…"}` ODER `{"pointer": "pfad.md#anker"}`,
  geprüft wie der `succeed`-Body (`server.ts#lineageChannelOf`: `intent` ≤ 10 000 Zeichen und 20 000 Bytes, `pointer`
  datiert, getrackt und sauber, sonst 400/409; leerer Body = 400). Überschreibt die vorige; die
  Session hält sie in ohnehin laufenden Turns aktuell. Gespeichert als `Slot.standingHandover
  {at, openedAt, intent, pointer}` (`server/types.ts#StandingHandover`), persistiert, an die Belegung
  gebunden: eine neue Belegung erbt keine. Game-Maker und Steward: 409 mit `reason`
  (dieselben Gründe wie unten) — niemand pflegt eine Übergabe, die keine Tür liest. Eine Standard-
  Program-MAIN darf sie seit 2026-10-07 schreiben (zweiter Schnitt, unten). **Eine Lane schreibt
  hier seit 2026-10-08 ihren STAND** (Zeile 14dd9154, §„Der Stand einer Lane" unten): nur
  `intent` — ein freier Text, was fertig ist, was fehlt, was blockiert —, ein `pointer` allein ist 400.
  Leser ist ihre MAIN, nicht die Owner-Tür: die verweigert eine Lane weiter mit `lane`, und der
  Kontext-Hinweis einer Lane (`tickMigrate`) bleibt auch bei frischem Stand stehen.
  Lesen: `GET /api/self` → `standingHandover` (`null` = keine geschrieben).
- **`POST /api/slots/:id/succeed`** (Owner-Credential, `server.ts#handleOwnerSucceed`) — beendet die
  RUHENDE Session und öffnet auf demselben Slot und cwd eine frische auf der ungebundenen Schiene
  (`server.ts#succeedGeneric`, geteilt mit `succeed`). In die Pane der Vorgängerin wird nichts getippt
  (Prompt-Log und e2e-Rekorder belegen es). Die stehende Übergabe wird der Kanal des Linien-Records
  (`lineage.record.intent`/`pointer`); der Brief bekommt hinter dem üblichen Ritual einen Abschnitt mit
  Schreibzeit und Alter der Übergabe und dem **Transkript-Rest** seit `at`
  (`server.ts#freshTranscriptTail`: Eingänge und Antworttexte, keine Werkzeugaufrufe, -ausgaben,
  Thinking oder Harness-Meta — Claude-Code-Plumbing nach Namen, `server.ts#FRESH_TAIL_PLUMBING`; ein
  Chat-Ansicht-Umschlag `<pasted_content …>` bleibt, er trägt die Worte des Owners; jeder Eintrag in der Mitte auf 1500 Zeichen gekürzt, neueste zuerst unter
  24 000 Zeichen). Ohne stehende Übergabe läuft die Tür trotzdem und sagt es: der Rest ist dann das Ende
  der Unterhaltung. Gelesen wird über den Konversationsleser des Slots — harness-neutral, bewiesen ist
  Claude; ohne lesbares Transkript steht `TRANSKRIPT-REST: unbekannt (<Grund>)`.
  Antwort wie `succeed` plus `briefBytes`. Verweigerungen, je `{error, reason}`: `not-active` (400),
  `busy` (409, Pane-Ausgabe binnen `MERGE_IDLE_MS` — dasselbe Prädikat wie `sleep`; zuletzt
  NACH dem Brief-Bau unmittelbar vor `respawnInPlace` erneut gefragt, `server.ts#succeedGeneric`
  `beforeKill`), `asleep`, `slot-changing` (auch: die Program-Bindung hat sich während der Vorbereitung
  bewegt), `steward`, `lane`, `game-maker`, `in-flight`, `pointer-uncommitted` (alle 409). Ein Body
  `{expectedOpenedAt}` (optional, so sendet ihn der Knopf „Neue Session jetzt“ im Übergabe-Popover) nennt
  die Belegung, für die gedrückt wurde: steht dort inzwischen eine andere, 409 `occupant-changed`, bevor
  irgendetwas geprüft wird. `GET` dieselbe Route ist die Vorschau des Knopfs (`server.ts#ownerSucceedPreview`):
  `ready`, `refusal`, Alter der stehenden Übergabe, Umfang des Rests, `source` (woraus die Nachfolgerin
  fortsetzt: `handover` = die stehende Übergabe der Session mit dem Rest danach, `transcript` = nur das
  rohe Transkript, `null` = nichts davon; der Knopf nennt es bei kaltem Cache als „Fleet-Übergabe“ bzw.
  „rohes Transkript“) und `says`, ein Satz, was die
  Nachfolgerin bekommt (`server/succession.ts#successorSentence`). Audit `main_succession` mit
  `owner-triggered`.
  **Program-Schiene (seit 2026-10-07):** ist die ruhende Session exakt gebundene MAIN Standard-Programs
  (`server.ts#boundProgramsForMain`, Slot + `openedAt`), fährt die Tür `server.ts#succeedProgramMain` —
  dieselbe Schiene wie `succeed` der Session: Founding-Marker, Program-Record (`captureProgramHandover`)
  im Moment des Kills, Bindungsschnitt auf die neue Belegung, Begleit-Programs mit. Kein `carry`. Die
  stehende Übergabe geht NICHT in den Record (der bleibt Byte für Byte, was die Self-Tür erfasst),
  sondern als Abschnitt hinter den Founding-Brief: `intent` wörtlich bzw. der `pointer`, mit Schreibzeit,
  Alter und dem Satz `wo beide sich widersprechen, gilt der Record` — der Record ist im Moment der
  Übergabe gemessen, die stehende Übergabe davor. Seit 2026-10-11 trägt auch `POST /api/self/succeed`
  der Standard-Program-MAIN die stehende Übergabe ihrer Belegung so im Brief (`server.ts#selfStandingHandoverLines`,
  hinter dem Record, mit demselben Vorrangsatz); vorher kam sie nur über diese Owner-Tür an. Danach der Transkript-Rest wie oben. Antwort wie
  `succeed` der Program-Schiene plus `briefBytes`; Fehler aus `succeedProgramMain` (Founding offen,
  Preflight) kommen unverändert, ohne `reason`. Game-Maker bleibt abgewiesen.
- **`GET /api/slots/:id/succeed`** (Owner) — die Lese-Tür für den Knopf, ohne Wirkung: `{ready,
  refusal: {reason, error} | null, rail: "program" | "generic", programs: [id…], idleMs, observed, idleThresholdMs, standingHandover: {at, ageMs,
  channel, pointer} | null, tail: {state, reason, entries, omitted, chars}, source, says}`. Sie liest das Transkript,
  ist also kein 2-s-Poll; dafür trägt die Zeile in `GET /api/sessions` `standingHandover: {at}` (fehlt,
  wenn keine steht) neben dem vorhandenen `lastOutput` und `now`.

**Eine stehende Übergabe hält den Schwellen-Hinweis nicht auf** (W3 Auftrag 16, Owner 01.11.: früh und zwischen zwei Aufträgen
übergeben, zwei kleine Sessions statt einer großen). Bis dahin schwieg `tickMigrate` unter der Obergrenze, solange eine `frische` stehende
Übergabe stand; frisch zählte nur getippten Text, und ein Bauer blieb so nach jeder Übergabe frisch, bis zur Obergrenze. Jetzt kommt
der eine Hinweis je Gespräch an der Basis, mit oder ohne stehende Übergabe, nur nicht in einen kalten Cache und nicht in eine Pane,
deren Nachfolge schon unterwegs ist. Der Hinweis der Standard-Program-MAIN nennt die stehende Übergabe als Alternative.
**An der Obergrenze handelt Fleet** (K9 S3b; Bauleitung 14.10. für den Owner nach Mangel 65: Die Obergrenze gilt für jede
Session ohne Ausnahme, auch wenn eine fertige Übergabe bereitliegt): Einen zweiten Hinweis gibt es nicht
(`server/succession.ts#MAX_NUDGES`, ein Hinweis je Gespräch seit K16 Runde C); an der Obergrenze kommt die gewählte Handlung, die neue
Session über dieselbe Owner-Tür, die die stehende Übergabe liest.

Gemessen 2026-10-07 an einem echten Claude-Transkript (dieser Lane, 628 Zeilen, 1,79 MB jsonl) auf einer
Scratch-Instanz: Übergabe 8 min alt, Rest 9 Einträge / 1227 Zeichen, Brief **2242 Bytes**; ohne
stehende Übergabe 17 Einträge / 3899 Zeichen. Obergrenze: Ritual (~0,7 KB) + 24 000 Zeichen Rest.

## branches land — eine Session landet ihren eigenen Branch (seit 2026-10-18)

Owner Z132, 18.10.: Eine Session landet ihren Branch nach dem `passt` selbst, und `passt` ist ein Knopf im Menü der
git-Struktur. Der Owner drückt `Looks good` im Menü des Branches (`POST /api/branches/seen` mit der Spitze, die das Board
zeigt); danach landet die Session die Charge selbst:

```sh
curl -X POST http://<fleet-host>:<port>/api/self/branches/land -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  -H 'content-type: application/json' -d '{"subject": "Kurzer Betreff der Charge"}'
```

- Repo und Branch nennt der Checkout der Session: der Board-Branch in ihrem eigenen Worktree. `branch` im Body ist nur
  eine Gegenprobe — ein fremder Branch gibt 403; eine Session ohne eigenen Branch (Haupt-Checkout, Lane, losgelöst) 404.
- Gelandet wird nur, wenn das „passt“ auf genau der Spitze von jetzt steht (sonst 409 mit der Spitze, auf die es zielt)
  und ein brauchbarer Merge-Check vorliegt (`bun ci/merge-check.ts <branch> --base <chargeBase>`; sonst 409 mit dem Grund).
  `squash` wie an der Owner-Tür; `ohne Merge-Check` gibt es hier nicht.
- **Statt des `passt` auf jeder Spitze steht die ZUSAGE des Repos** (28.10.): `POST /api/branches/zusage {"repo": "<pfad>", "zusage": true}` an der Owner-Tür setzt EIN stehendes Wort
  für das Repo, `{"zusage": false}` nimmt es zurück. Sie ist standardmäßig aus, liegt in `fleet.json` unter
  `landZusagen` (überlebt den Neustart) und ersetzt nur das „passt“ auf der Spitze — nie den grünen Merge-Check, nie
  den Audit nach dem Land, und die Owner-Tür prüft sie nicht. `GET /api/self/branch` und `GET /api/branches` zeigen
  `zusage: {on, at}`; ein Land, das auf ihr stand, antwortet `zusage: true` und trägt `zusage: true` an seiner
  Land-Zeile (`passt` ist dann false). Ohne beides nennt der 409 beide Wege: Spitze markieren oder Zusage setzen.
- Derselbe Kern wie `POST /api/branches/land` (server/branch-land.ts). Die Antwort sagt `deploy`, wenn der Server aus
  diesem Repo läuft — deployen tut weiter der Owner bzw. die Bauleitung.

## repos audit-tip — `POST /api/self/repos/audit-tip` (seit 2026-10-19, bau/ohne-owner-token)

Dasselbe Verb wie die Owner-Tür `POST /api/repos/audit-tip` (`server.ts#auditTipVerb`). Es reiht den vollen
Audit der Integrationsspitze des Server-Repos höchstens einmal ein und bewegt nichts. Die Tür beantwortet die
Orchestratorin und eine gebundene Program-MAIN (`server.ts#selfDoorRoleOf`; die Bindung geht vor dem Label).
Eine MAIN fragt nur aus einem Checkout des Server-Repos (gleiches `--git-common-dir`); aus einem anderen
Projekt bekommt sie 409. Lane, Steward und jede ungebundene Session bekommen 409, ohne Token gibt es 401. Body und Antworten wie an der
Owner-Tür: `{"sha"}` als Sperre, 409 bei einer anderen Spitze. Das Audit-Log schreibt `audit_tip` mit der
Session als `actor` und `<rolle> slot=… openedAt=…` im Detail. `ctl.sh commit main` fragt in einer Fleet-Pane nur diese Tür und
nimmt auch ihre Ablehnung als Antwort. Die Owner-Tür fragt es nur mit ausdrücklichem Owner-Token oder ohne
Self-Token, also im Terminal des Owners (`ctl.sh#pane_self`).

Was den Audit ersetzt (Prüf-Siegel, `server/pruef-siegel.ts#deckung`): ein Server MIT Audit-Befehl nimmt ein fremdes Siegel der Tiefe
`check` nie als sein Audit (dann reiht diese Tür ein); fremde `audit`-Siegel und eigene Siegel jeder Tiefe decken. Ein Server OHNE
Audit-Befehl öffnet sein Deploy-Tor nur mit fremden Siegeln, jeder Tiefe.

## merges — `GET /api/self/merges` (seit 2026-10-19, bau/ohne-owner-token)

Der Land-Sensor ohne Owner-Token, nur lesend. Er antwortet `{scope, rows, busy}`. Je Zeile steht
`{slot, name, running, last, lastIs, lane, waitRound?, retryAt?}`, genau die Felder von `GET /api/slots/:id/merge`
(`server.ts#mergeViewOf`). `busy` folgt der Regel von `ctl.sh merges`: ein laufender Job oder eine
`interrupted`-Zeile ohne verify.
- **Orchestratorin:** `scope: "fleet"`, jede Lane, dazu die Sitze, deren Urteil die Lane überlebt hat (`lane: null`).
- **Gebundene MAIN:** `scope: "repo"`, nur die Lanes ihres eigenen Repos (gleiches `--git-common-dir`). Die
  Branches eines anderen Projekts sieht sie nicht.
- Lane, Steward und ungebundene Session bekommen 409, ohne Token 401.

`ctl.sh merges`, `wait merge` und damit `commit main` lesen in einer Fleet-Pane nur diese Tür, ohne `fleet.json`
und ohne Owner-Token (`ctl.sh#pane_self`). Lehnt sie ab, bleibt die Live-Hälfte UNKNOWN. Den Owner-Weg nehmen sie
nur mit ausdrücklich gesetztem `FLEET_CTL_TOKEN`/`FLEET_TOKEN` oder ohne Self-Token.

## adjudicate — `POST /api/self/post-land-audits/adjudicate` (seit 2026-10-19, bau/ohne-owner-token)

Die Orchestratorin beurteilt ein rotes Post-Land-Audit mit ihrem eigenen Token. Body, Prüfung und Rail sind die der
Owner-Tür (`{at, verdict, note?}`, `server.ts#writeAuditAdjudication`). In `audit-adjudications.jsonl` steht
`by: {role:"orchestrator", slot, openedAt}` statt `by:"owner"`, und der Lader liest es so zurück
(`#orchestratorBy`). Ein Urteil der Orchestratorin ist keine Quelle für die carried-flake-Regel; die trägt nur
Owner-Flakes weiter. Eine gebundene MAIN bekommt 409 (sie hebt `attention`), jede andere Session ebenso.

## branches — `POST /api/self/branches`, `POST /api/self/branches/open` (seit 2026-10-19, bau/ohne-owner-token)

Eine Session öffnet einen Board-Branch und eine zweite Session darauf, ohne Owner-Token. Body und Antworten sind die
der Owner-Türen `POST /api/branches` und `/api/branches/open` (`server.ts#createBoardBranch`, `#openBoardBranch`).
`repo` ist optional und meint dann das eigene Repo:

```sh
curl -X POST "$FLEET_SELF_URL/api/self/branches" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  -H 'content-type: application/json' -d '{"name":"Partner"}'
curl -X POST "$FLEET_SELF_URL/api/self/branches/open" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  -H 'content-type: application/json' -d '{"branch":"branch/partner","goal":"…"}'
```

- Erlaubt für jede Nicht-Lane-Session außer dem Steward, nur im eigenen Repo (gleiches `--git-common-dir`). Sonst 409.
- Die aufrufende Session wird Öffnerin. Sie und die neue Session schreiben sich im Postfach
  (`{to:{kind:"session",slot}}`, §messages, K13).
- Das Ziel kommt als erste Nachricht. Es beginnt mit „[opened by the session in slot N through POST /api/self/branches/open — it is your counterpart in
  the mailbox]“ (an der Ordner-Tür `POST /api/self/seats/open`), der Kopf lautet „goal of a branch (from its opener; the first line names the door)“.
- Ein Board-Name, der ein Rollen-Label ist (Orchestrator, `⚙ steward`), gibt 409. Er würde das Label der neuen Session.
- Die Session auf dem Branch baut und startet schlank: nur die Werkzeuge in `.fleet/sitz-werkzeuge.json` (`bau`),
  ohne `~/AGENTS.md`; ihre MCP-Server bleiben. Was sie wirklich bekommt, zeigt `GET /api/slots/<n>/fassung`.
- **Ein Kind ist nie weiter als seine Öffnerin** (seit 2026-10-22, Befund F4 der Sicherheitsprüfung,
  `server/kind-weite.ts`). Was die Öffnerin hat, liest der Server an ihrem Slot ab, nie aus dem Body:
  - **Ohne Schranke** ist nur Claude Code in `bypassPermissions` (die Orchestratorin) oder Codex mit
    `danger-full-access` und `approval: never`. Eine solche Öffnerin öffnet wie die Owner-Tür, der Body bleibt
    unverändert, mit einer Ausnahme: am Mac öffnet sie keinen ungezäunten pi-Sitz (`pi`, `pi-unfenced`,
    `pi-zai-unfenced`), weil das Modell eines anderen Anbieters dort das ganze Home der Person läse (Richtung, Grenzen:
    andere Anbieter nur auf dem Workhorse). Die Tür antwortet 409 und nennt `pi-zai` auf dem Workhorse; die Owner-Tür
    startet ihn weiter. Dasselbe gilt für einen pi-Sitz, den die Person dort öffnete (er öffnet keinen zweiten), und für eine
    Zeile, deren Karte (`ROLLE`) einen solchen Harness nennt: Ihre Freigabe und der Takt starten ihn am Mac nicht.
  - **Jede andere Öffnerin** öffnet nur ihren eigenen Harness. Fehlt `harness`, ist es ihrer. Ein anderer Harness
    gibt 409, auch ein engerer: Klassifizierer, Sandbox und Freigabe lassen sich nicht gegeneinander aufrechnen.
    Die eine Ausnahme (Owner 2026-10-29): eine Claude-Code-Öffnerin öffnet auch die gezäunten pi-Sitze
    `harness: "pi-zai"` (GLM) und `harness: "pi-deepseek"` (DeepSeek), beide im selben bwrap-Zaun (nur ihr Worktree
    beschreibbar; besteht der Selbsttest des Zauns nicht, startet pi nicht). Weder `pi-zai-unfenced` noch `pi`,
    `pi-unfenced` oder Codex, und keine Codex-Öffnerin; die `rechte` des Kindes werden weiter wie unten verglichen.
  - **Codex unter Codex:** Sandbox (`read-only` < `workspace-write` < `danger-full-access`) und Freigabe
    (`on-request` < `never`) sind je höchstens die der Öffnerin. Ohne `permissions` erbt das Kind ihre statt
    Codex' Standard `danger-full-access`/`never`. Sind ihre nicht lesbar, gilt die engste.
  - **Claude Code unter Claude Code:** Das Kind startet ohne Rolle, also in `auto`. Seine `rechte` geben keinen
    Befehl freier als ihre. Je Befehl gilt: gesperrt < der Klassifizierer entscheidet (keine Regel; so steht
    jeder Befehl ohne `rechte`) < ohne Rückfrage (Allow-Regel). Ohne `rechte` erbt das Kind ihre.
  - Die Ablehnung ist 409 und nennt, was weiter wäre („… — a session opens no seat wider than itself“).
  - `model`, `effort` und `profil` sind keine Rechte und gehen weiter wie bisher.
  - **Dieselbe Regel an den Aufgaben-Türen** einer Program-MAIN (seit 2026-10-22, `server.ts#selfSpawnCapped`,
    `server/kind-weite.ts#spawnNieWeiter`): `POST /api/self/tasks` (Harness und `permissions` der Zeile, jede Variante,
    die ROLLE einer Autorenkarte, die einen fehlenden Spawn füllt) und `POST /api/self/tasks/:id/spawn` merken keine Lane
    vor, die weiter ist als die MAIN; Ablehnung 409, Fehlendes erbt die Zeile von ihr. Eine Lane trägt keine `rechte`,
    darum zählen dort nur Harness und Codex-Schranken. Die Owner-Türen bleiben, wie sie sind. Offen (Mangel 108): der
    Karten-Sweep füllt einen fehlenden Spawn später aus einer ROLLE-Zeile, ohne die Einreicherin zu kennen.
- **`role` an der Branch-Tür** (Auftrag Leitung): dieselbe Rolle wie an der Ordner-Tür (Regal oder hier gebildet;
  `server/selbst-sitze.ts#rolleSteinDerTuer`), dieselben Prüfungen — ihr Bundel faltet in die Rechte des Kindes,
  und `kindNieWeiter` hält das Ergebnis an die Öffnerin. Ein Kind mit `role` erbt nichts: nicht die Bibliothekswahl
  der Öffnerin, nicht ihre eigenen Packs — was der Body selbst an `bibliothek` nennt, gilt weiter. An der Owner-Tür
  faltet `rolleAnDerOwnerTuer` (wie an `POST /api/slots/<n>/open`).

## regal — `GET /api/self/regal` (die Katalog-Karte vor dem ersten Open)

Eine Zeile mit dem, was ein Sitz beim Öffnen wählt: die Regalrollen mit Stufe, Rechten, Packs und erstem Satz, daneben
nur die Packs, die der Aufrufer im gefragten Ordner wirklich in `bibliothek` nennen darf — ohne alte Aliase (gleiche
Quelle), ohne Lane-/Orchestrator-, private/importierte/persönliche und im Fremdordner ohne Fleet-only-Packs, jeder
markiert als `worker`, `lead` oder `fleet` (`server/selbst-sitze.ts#regalKatalogAusWissen`). Ordner-Regel: ohne
Parameter gilt der eigene Ordner (`s.cwd`), optional `?cwd=<pfad>` (unter `seatRoot`, wie `seats/open`) und
`?harness=<id>`. Recht `seat.open` (was Öffnen fragt, fragt das Lesen).

## setups — `POST /api/self/agenten`, `POST /api/self/agenten/:id/kopie`, `GET /api/self/setups/:id/datei`, `POST /api/self/setups/import` (seit 2026-10-30, Richtung Schritt 4)

Das Setup als solches in der Hand des Sitzes (Owner 29.10.: Ein Sitz richtet einen anderen Agenten
ganz ein und ändert auch dessen Setup). Drei Rechte, die kein Rollenbundel trägt — der Owner vergibt sie je Sitz (`POST /api/slots/<id>/rechte`);
ohne Recht antwortet die Tür 409 mit `missingRight`:

- **`setup.save`** — `POST /api/self/agenten` nimmt denselben Body wie `POST /api/agenten` (`name`, `wahlen`, `agentMd?`,
  auch `vonSlot`; an dieser Tür nennt `vonSlot` nur den eigenen Platz — das Setup eines fremden Sitzes speichert der
  Owner), und `POST /api/self/agenten/<id>/kopie` kopiert einen bestehenden Agenten zu einem eigenen, der `copy of` und
  `derived from` trägt. Dieselbe Route wie am Owner-Tor (`server/agenten.ts#agentenRoute`).
- **`setup.export`** — `GET /api/self/setups/<id>/datei` exportiert die Setup-Datei eines eigenen Agenten oder einer
  gespeicherten Konstellation; dieselbe Route wie am Owner-Tor (`server/setup-datei.ts#setupRoute`). Persönliches Wissen
  reist nur als leerer Platz — eine Datei mit persönlichem Text verweigert die Tür.
- **`setup.import`** — `POST /api/self/setups/import` importiert eine Setup-Datei: erst die Vorschau
  (`{"datei": …}`), dann das Schreiben (`{"datei": …, "schreiben": true}`). Beide hinter demselben Recht — die
  Vorschau ist die erste Hälfte desselben Akts. Dieselbe Route wie am Owner-Tor; die Grenzen bleiben: Rechte aus der
  Datei kommen gedeckelt an (`src/sitz.ts#rechteGedeckelt`), eine Freigabe über den Deckel gibt weiterhin nur der Owner
  (`POST /api/k15/freigabe` bleibt hinter dem Owner-Tor), nichts Importiertes startet in bypass oder in einer Rolle
  ohne Bestätigung, und ein später daraus geöffneter Sitz ist an der Öffnen-Tür durch `kindNieWeiter` gedeckelt.
  Ein Ein-Sitz-Import erbittet seine Rechte wie eine Konstellation: die Zusagen der Datei (`may.rechte.recht`) und die Stufe
  über „bauen“ stehen in Vorschau und Hinweis, kommen aber nicht an; die Antwort des Schreibens nennt sie in
  `erbetenRechte` (`agent`, `stufe`, `recht`, `door`). Die Tür dafür ist `PUT /api/agenten/<id>` des Owners: sein Speichern
  setzt die Rechte und nimmt die Marke „importiert“ (eine Freigabe, `POST /api/k15/freigabe`, gibt es nur je Position).

**Ein Sitz aus einer importierten Datei öffnet in jedem Ordner.** Der Import legt den Text jedes Packs, den die Datei trägt, aufs Regal
(`setup-bausteine.json`, mit dem Hash der Datei), auch wenn die Bibliothek des Empfängers denselben Pack hat: Fleets Register gibt manche
Packs nur im eigenen Repo (`seat-start`), und der Sitz aus der Datei liest sie sonst im fremden Ordner nirgends (vorher 400 „Fleet's library has
no pack … for a seat in this folder“). `server.ts#seatKnowledgeFor` hängt die Regal-Packs hinter Register und eigene Packs an, nur wo die Kennung
frei ist: ein Text aus einer Datei tritt nie an die Stelle eines Packs aus Fleets Register, und trägt eine Datei unter derselben Kennung einen
anderen Hash, steht er unter `id-hash8` (`vorschau.collisions`), gekürzt auf 80 Zeichen und frei vergeben (`-2` …); derselbe Text ein zweites Mal
trifft seine Regal-Kopie am Hash. Export und Import schreiben nur diese Form; eine ältere Datei mit `id@hash8` wird beim Import normiert (`tuerPackId`). Ein Regal-Pack kommt nur,
wenn er gewählt ist (`SeatPack.mitgereist`), steht nicht im Katalog des Startfensters, und die Self-Tür wählt ihn für ein Kind nicht
(„came with an imported file“). Ein Pack, für den die Datei keinen Text hat, reist nicht mit: ein persönlicher Platz des Absenders ohne eigenen Text
beim Empfänger (das Regal merkt sich den leeren Platz, die Tür lässt den Namen durch, der Start nennt ihn `EMPTY PLACE <id> — …` wie bei einem
mitgereisten Sitz, und ein zweites Teilen trägt ihn wieder als leeren Platz; gefüllt wird er nur mit einem eigenen Pack der Person, nie mit einem
Pack aus Fleets Register), und
eine alte Agent-Datei (`fleet-agent/1`, nur Kennungen) mit einer Kennung, die die Bibliothek des Empfängers nicht kennt. Das Schreiben antwortet
mit `weggelassen: [<pack-id>]`. Der Agent, den ein Ein-Sitz-Import anlegt, behält je Pack Kennung **und Hash** (`Agent.packHashes`, `GET /api/agenten` zeigt sie): sein Start liest je
Pack den Text mit diesem Hash (`server.ts#packsNachHash`) — den des Registers (oder des Ordners), wenn der Hash passt, sonst den vom Regal, das je
(Kennung, Hash) einen Text hält und beim zweiten Import nichts ersetzt. Ist Fleets Register weitergegangen, steht im Start `~ pack <id>: read from the
file's text (<hash12>); this folder's library has <hash12> now`; gibt es den Text zum Hash nirgends, wird der heutige gelesen und `~ pack <id>: the file
names <hash12>, no text with that hash is here …` nennt es, nie ein stilles Tauschen. Ohne Hash am Agenten entscheidet die Kennung allein, wie vorher; ein Sitz
im Fleet-Repo, dessen Hash passt, liest Fleets Packs wie vorher. Damit hängt es nicht mehr davon ab, ob der Import einen Pack „local“ nannte (gegen Fleets
Bibliothek) und der Sitz ihn in seinem Ordner fand: der Text der Datei steht immer auf dem Regal. Ein gewähltes Konzept, das es hier nicht gibt (keine
`FLEET_KONZEPT_ROOT`, unbekannte Kennung), steht im Start als `− concept <id>: not found here …`.

**Wie ein Konzept in die Wahl eines Agenten kommt.** Ein eigener Agent wählt Konzepte mit `wahlen.konzepte`, einer Liste von Konzept-Kennungen
(`POST /api/agenten` oder `…/kopie`); der Agent trägt nur die Kennungen, nie den Text. Beim Start sucht `server/setup-datei.ts#steineFuerAgentWahl` jede Kennung
zuerst im Regal (`setup-bausteine.json`: ein Konzept, das eine importierte Datei trug), dann im Konzept-Ledger, dem Ordner `FLEET_KONZEPT_ROOT`: darin liegt je
Konzept ein Ordner `<konzept>/` mit `versionen.jsonl` und `v1.md`, `v2.md` …, und gelesen wird die höchste Version, deren Text den `sha256` ihrer Zeile hat
(`liesKonzept`). Steht `personal: true` im Kopf des Textes, ist das Konzept persönlich: es reist nie in eine Datei (ein leerer Platz), und ein Sitz, der nicht
Anthropic ist, bekommt es nicht (`− concept <id>: … left out`). Ein Konzept, das es weder auf dem Regal noch im Ledger gibt, steht im Start als
`− concept <id>: not found here …`. Im Start steht jedes gefundene Konzept als `+ concept <id> (author: …)` samt Text, hinter der Rolle, wenn der Agent eine
hat (`FLEET ROLE (<id>, author: …)`, dann `DIRECTION — empty place …`). Dieselben Zeilen zeigt die Vorschau vor dem Start: `GET /api/founding-plan?…&anlass=neu&agent=<id>`
liest auch die `rolle` des Agenten (sie gibt nur Text, keine Rechte: die Rechte kommen aus `wahlen.rechte`) und liefert denselben Start-Hash, den die Tür beim Öffnen
prüft. Nur Fleets eigene Orchestratorin (`agent=orchestratorin`) hat einen Plan der eigenen Rolle (`role=orchestratorin`).

Dieselbe Tür liest alle drei Formate (`fleet-setup/1`, `fleet-agent/1`, `fleet: "konstellation"`); das Board
teilt und importiert nur noch über `GET /api/setups/<id>/datei` und `POST /api/setups/import`. `GET /api/agenten/<id>/datei` und
`POST /api/agenten/import` bleiben für ältere Aufrufer.

Was der Setup-Hash deckt: Name, Sitze, Kanten, Rollen, die Aufgabe und jeden Baustein mit seinem Text-Hash und mit jedem Feld,
das den Start formt — bei einem Pack `way`, `useWhen`, Quellen und Autor, bei einem Konzept Autor, Zweck und Geltung. Nicht
darin: `derivedFrom`, `derivedFromLine` und Läufe. Eine Datei, die vor dieser Erweiterung gehasht wurde (Bausteine nur mit
id/Hash/persönlich), bleibt lesbar; ihr Export trägt dann den neuen Hash und nennt die alte Datei in `derivedFrom`.
„Derived from“ ist immer ein Setup-Hash: die Kopie eines Agenten ohne Setup-Hash trägt keinen (der Agent-Hash steht nur in
„copy of“, `kopieVon`). Eine unveränderte Datei behält beim Rundlauf (Export, Import, Export) ihren Hash und hat `derivedFrom:
null`; was der Import selbst füllt (Modus `auto`, der Standard-Plan, der Rollentext als Purpose), schreibt der Export nicht
als Wahl zurück.

```sh
curl -X POST "$FLEET_SELF_URL/api/self/agenten/pruefer/kopie" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  -H 'content-type: application/json' -d '{"wahlen":{"model":"claude-haiku-5-5"}}'
curl -s "$FLEET_SELF_URL/api/self/setups/pruefer-haiku/datei" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)
curl -X POST "$FLEET_SELF_URL/api/self/setups/import" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  -H 'content-type: application/json' -d '{"datei":{…}}'
```

### Die Konstellation, die ein Sitz führt — `POST /api/self/konstellationen` (seit 2026-10-30, F1)

Recht **`setup.save`** (kein Rollenbundel). Body `{"name"?}` (höchstens 80 Zeichen; sonst heißt sie „Constellation of slot N“), kein anderes Feld.
Gespeichert wird, was die Session führt: ihr eigener Sitz und die lebenden Sitze, die sie geöffnet hat (`geoeffneteKinder`, höchstens
`FLEET_SELF_SEAT_CAP`) — ohne ein solches Kind 409 mit dem Weg zum Öffnen. Je Sitz: Harness, Modell, Effort, Modus, Zweck (`Slot.agentMd`),
gelesene Packs, die gebildete Rolle samt Starttext und Bundel (`Slot.rolleStein` → Regal), sein Ziel (`start.goal`, aus `start-historie.jsonl`;
nach einer Nachfolge das jüngste Ziel derselben Linie) und sein Ordner als leerer persönlicher Platz (`start.folder`, Hinweis relativ zur Sitz-Wurzel,
nie ein absoluter Pfad). Kanten: je Kind `reports-to` die Öffnerin; die Postfach-Paare folgen daraus und stehen nicht in der Datei.
Die Marke des Sitzes gilt wie bei einem gespeicherten Agenten: Rechte gedeckelt (`rechteGedeckelt`, im Speicher und beim Start durch `sitzRechte`),
bypass wird nicht übernommen, keine Fleet-Rolle, nur der gebildete Rollenblock. Antwort 201 `{ok, konstellation:{id,name,seats}, hinweise, datei}`;
`GET /api/self/setups/<id>/datei` (Recht `setup.export`) gibt die Datei, die ein zweites Fleet über `POST /api/self/setups/import` ganz liest —
die Vorschau nennt `seatList` (Name, Rolle, Ziel je Sitz), `edges`, `requestedRoles` und die leeren Ordnerplätze (`emptyPlaces`: `folder:<sitz>`).

Eine Position einer importierten Konstellation startet mit dem Ziel der Datei und in dem Ordner, den die Person für ihren leeren Platz wählt — siehe §seats
(„Eine Position aus einer Datei öffnen“), dieselben Regeln an der Slot-Tür des Owners, der Ordner-Tür und der Branch-Tür.

Ein Sitz, der aus einem gespeicherten Agenten oder einer importierten Datei startet, trägt deren Setup-Hash in seiner
Fassung (`GET /api/slots/<n>/fassung` → `setupHash`, neben dem Start-Hash; der Start-Hash bleibt der über das, was
hier startet). Ein Sitz ohne gespeichertes Setup nennt keinen.

Was eine Session speichert, ist nicht die Hand des Owners: jeder Agent, den diese Tür schreibt, trägt die Marke `vonSitz`
(des Sitzes, der speichert — die Antwort nennt sie, und die Liste des Owners `GET /api/agenten` sagt in `quelle`, wer ihn
speicherte). Die Marke wirkt an jeder Öffnen-Tür, der des Owners eingeschlossen: ein so gespeicherter Agent startet nie in
bypass und nie in einer Rolle, und seine Rechte liegen gedeckelt im Speicher wie die eines Imports
(`src/sitz.ts#rechteGedeckelt`; `gedeckelt` in der Antwort nennt, was der Deckel zurückhielt). Der Deckel behält die Zusagen
(`recht`), die die speichernde Session selbst wirksam hat — sie gibt weiter, was sie darf, nicht mehr —, außer denen, die nur der
Owner gibt (`RECHTE_NUR_DURCH_OWNER`: `overview.fleet`, `owner.bot`), und nennt die übrigen mit
ihrer Kennung in `gedeckelt`; die Stufe über „bauen“ und die Befehle darüber fallen wie bei einem Import. Erst die Änderung durch den
Owner (`PUT /api/agenten/<id>` hinter seinem Tor) nimmt die Marke — dann öffnet seine Hand, was die der Session nicht gab.

## constellation — `GET /api/self/constellation` (seit 2026-10-30, F6)

Ein Sitz sieht die Konstellation, in der er steht — nicht sich selbst (Owner 29.10.: Agenten dürfen die anderen Agenten ansehen und nachvollziehen; eine Tür auf den
eigenen Aufbau wollte er nicht, darum zeigt diese nie die eigenen Steine). Self-Token, kein Recht, nur lesen. Antwort `{ me, seats }`:

- **`me`**: `slot`, `role` (`{id,name}` einer gebildeten Rolle oder `null`), `reportsTo` (die Öffnerin, sonst die Position über seiner; `{slot, name, state}`) und
  `position` (`{konst,pos,name}`, wenn er aus einer gespeicherten Konstellation startete).
- **`seats`**: die Sitze, denen er schreiben darf — Öffnerin (`opener`), Kinder (`child`), Geschwister (`sibling`), dieselben Paare wie `server/selbst-sitze.ts#sitzGegenseite`
  — und die anderen Positionen seiner gespeicherten Konstellation (`position`). Je Sitz `slot` (null: nicht gestartet), `position`, `name`, `relations`, `folder`
  (`{path, hint}`; `path` nur unter der eigenen Sitz-Wurzel, sonst nur der Name des Ordners als `hint`; eine nicht gestartete Position trägt den Hinweis des Absenders),
  `role`, `purpose` (nur der Titel), `harness`, `model`, `effort`, `state` (`live` | `ended` | `not-started`) und `address` (`{kind:"session",slot}`; `null` für beendet,
  nicht gestartet und eine lebende Position, die kein Postfach-Gegenüber ist), bei einer gebildeten Rolle, deren jüngster lebender Inhaber der Sitz ist, `roleAddress`.
- Die Paare folgen der Linie: nach der Nachfolge der Aufruferin oder eines Kindes (`openedBy` bleibt, wie `geoeffneteKinder` es zählt) liest sie dieselben Sitze. Ein beendetes
  Kind (höchstens zehn, aus `start-historie.jsonl`) bleibt mit `state: "ended"` in der Liste. Ein Sitz außerhalb jeder Konstellation bekommt `seats: []`.

```sh
curl -s "$FLEET_SELF_URL/api/self/constellation" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)
```

## seats und roles — `POST /api/self/seats/open`, `POST /api/self/roles`, `GET /api/self/roles`, `GET /api/self/roles/:id/datei` (seit 2026-10-30, Richtung Schritt 5)

Agenten richten Agenten und Rollen ein (Owner 29./30.10.: Jeder Agent, jede Rolle und jede Konstellation
lässt sich einrichten). Zwei Türen, die bisher nur der Owner hatte:

- **`seat.open`** (Bundel generic, MAIN, Orchestratorin) — `POST /api/self/seats/open` öffnet einen Sitz in einem ORDNER, nicht nur
  einen Branch des eigenen Repos. Body wie die Owner-Tür `POST /api/slots/<n>/open`: `cwd` (Pflicht), `harness`, `model`, `effort`,
  `purpose`, `bibliothek`, `goal` oder `aufgabe` (die erste Nachricht), `rechte`, `permissionMode`, `label`, `sitz`, `agent`,
  `role`. Die Tür geht durch DENSELBEN Weg wie die des Owners (`server.ts#openSeatInFolder`) und durch dieselbe Deckelung wie die
  Branch-Tür (`server/kind-weite.ts#kindNieWeiter`): nie ein weiterer Harness oder Zaun (eine gezäunte Öffnerin öffnet nie ein
  ungezäuntes Kind), nie ein weiterer Modus (der Klassifizierer an: nie bypass), nie ein Recht, das die Öffnerin nicht hat; ein Label,
  das als Rolle gelesen würde (`Orchestrator`, `steward`), und ein `plan` sind abgewiesen. Antwort 200 mit `slot`, `openedAt`, `cwd`.
  - **Ordner:** unter `FLEET_SELF_SEAT_ROOT` (aufgelöst, Symlinks eingeschlossen); ohne die Variable das Home des Nutzers, keine
    Verweigerung — eine ungezäunte Session kann ohnehin jeden Befehl als dieser Nutzer laufen lassen, der Zaun hält über `kindNieWeiter`.
    Ein Ordner außerhalb: 409 mit der Wurzel im Satz.
  - **Deckel:** `FLEET_SELF_SEAT_CAP` (Standard 5) lebende Sitze, die diese Session über ihren Platz geöffnet hat
    (`server/selbst-sitze.ts#geoeffneteKinder`); der Satz nennt die Zahl. Die Zahl aller Sitze begrenzt weiter `FLEET_MAX_SESSIONS`.
  - **Postfach:** die Öffnerin und das Kind sind einander Gegenüber, zwei Kinder derselben Öffnerin auch (`server.ts#folderPeers`).
  - **`bibliothek`:** wie an der Owner-Tür, mit einer Grenze (F3, 2026-10-30): eine Liste Pack-Ids aus Fleets Bibliothek gibt dem Kind genau diese
    (`["setting-up-agents"]`, wörtlich im Start; eine unbekannte oder private Id ist 400), `false` keine, `true` oder nichts die Voreinstellung des
    Ordners — `true` schaltet an dieser Tür nie die ganze Bibliothek an. Vorher warf die Tür eine Liste weg (`bibliothekDerTuer`, Abnahme 22.10.);
    sie gibt nur Text, den jeder Sitz mit Self-Token ohnehin über `GET /api/self/context/<id>` ausleiht. Dasselbe gilt an `POST /api/self/branches/open`.
    **Ein Kind erbt an dieser Tür nichts von seiner Öffnerin** (Owner 5.11.: ein persönlicher Pack geht nur mit, wenn ihn jemand ausdrücklich nennt): weder ihre Bibliothekswahl noch die Packs, die sie
    sich selbst gab (`Slot.selbst`); ohne `bibliothek` im Body startet es wie jeder Sitz an dieser Tür. Nur `POST /api/self/branches/open` erbt beides, und auch dort
    nie einen persönlichen Pack (einen eigenen, einen mitgereisten, einen mit der Marke `personal`), weder in der Wahl noch in den Packs
    (`server/selbst-einrichten.ts#erbeDerTuer`). Ein geerbter Pack steht in Start und Fassung des Kindes als `+` Zeile mit der Öffnerin und ihrem Slot als Autor
    („the session in slot N“), nicht als „your predecessor in this slot“. Die eigene Nachfolge eines Sitzes bleibt, wie sie war.
  - **`purpose`:** ein Text, der durch eine Selbst-Tür kommt, trägt seinen Autor („written for you by the session in slot N“) in
    Start und Fassung, nie als Wort des Owners (`server/agentmd.ts#agentMdBlock`); dasselbe gilt jetzt an der Branch-Tür.
- **Einen genannten Pack zurücknehmen** — `POST /api/self/seats/<n>/zuruecknehmen {"packs": ["<id>"], "why": "…", "openedAt"?}` (Self-Token der Öffnerin
  oder einer Nachfolgerin in ihrer Linie, kein Recht) und `POST /api/slots/<n>/zuruecknehmen` (Owner-Schlüssel, derselbe Body) nehmen einen Pack, den die Öffnerin
  beim Start in `bibliothek` nannte, aus dem NÄCHSTEN Start dieser Linie (`server/pack-zuruecknehmen.ts`): der laufende Start bleibt, die Nachfolge startet ohne ihn
  (`server/selbst-einrichten.ts#bibliothekDerNachfolge`), und ihr Start zeigt `− pack <id> (author: <wer>): taken back from the packs your opener named …`. Die Tür nimmt
  nur heraus, gibt nie einen Pack und nie ein Recht; jede andere Aufruferin, ein nicht genannter Pack, eine Lane und eine stehende Rolle bekommen 409 mit einem Satz
  (`refusal`). Gespeichert in `Slot.selbst.zurueck`, im Verlauf als Zeile des Setups dieser Linie (wer, wann, warum, die Liste davor).
- **Eine Position aus einer Datei öffnen** (Runde 2, F1): `"sitz": "<konst>/<pos>"` (an dieser Tür nur `"<pos>"` in der Konstellation der Öffnerin) bringt, was die
  Datei der Position mitgibt. **Ziel:** ohne `goal`/`aufgabe` ist `Position.ziel` die erste Nachricht, mit dem Kopf „the goal of this position in the constellation
  <name> — from the file“; ein `goal` im Body gilt vor ihm (die Antwort: `goalFromFile: "replaced"`, sonst `"used"`). **Ordner:** `Position.ordner` ist ein leerer
  persönlicher Platz, `cwd` füllt ihn; ohne `cwd` antwortet die Tür 400 `folder for seat "<pos>": a folder under your seat root, the sender used "<hint>"` — nur
  diese Tür nimmt ohne `cwd` den Hinweis neben dem Ordner der Öffnerin, wenn es ihn gibt. Die Branch-Tür füllt den Platz mit dem Worktree des Branches. Der Brief
  nennt beides: `GET /api/slots/<n>/fassung` im Teil `aufgabe` das Ziel „told first (from the file)“ und im Teil `wer` den gefüllten Platz, `GET /api/self` unter
  `sitz` (`goal`, `folder`).
- **`role.form`** (kein Bundel; der Owner vergibt es je Sitz) — `POST /api/self/roles {"name", "text", "rights"?, "packs"?}` bildet eine Rolle:
  ein Name (daraus die Kennung der Adresse), ein Bundel nie weiter als die wirksamen Rechte der Bildnerin (sonst 409 mit
  `missingRight` des ersten Rechts, das weiter wäre), ein Starttext und die Packs vom Regal oder aus der Bibliothek. Sie liegt als
  `SetupRole` auf dem Regal (`server/setup-datei.ts`), kein zweites Format. Fleets Rollen (`orchestrator`, `program-main`, `lane`,
  `steward`, `main`, …) und jeder Name, den `isOrchestratorLabel` oder die Steward-Prüfung als Rolle läse, sind abgewiesen.
  Eine schon gebildete Kennung bildet nur ihre Bildnerin neu (Platz und Ordner; eine Nachfolge bleibt dieselbe Linie), jeder andere Sitz bekommt 409.
  `GET /api/self/roles` listet die hier gebildeten und verlangt `seat.open`, nicht `role.form`: wer nur öffnet, findet so die Rolle, in der er ein Kind öffnet.
- **Ein Sitz in der Rolle:** `role: "<id>"` an der Öffnen-Tür. Eine hier gebildete Rolle, oder eine importierte, deren Rechte der Owner
  bestätigt hat (`POST /api/k15/freigabe` an der Position, die den Rollensitz trägt; sie gilt den Rechten, die sie bestätigte — hat die
  Rolle heute andere, wartet sie wieder; eine Rolle ohne Rechte hat nichts zu bestätigen); vorher 409 mit dem Satz „its rights wait for the
  owner's confirmation“ (`server/selbst-sitze.ts#rolleSteinDerTuer`). Das Bundel kommt als Zusagen dazu (additiv, danach von `kindNieWeiter` an die
  Rechte der Öffnerin gedeckelt), der Starttext steht in Start und Fassung („Rolle“). Die Adresse `{"kind":"role","role":"<id>"}`
  geht an den jüngsten lebenden Inhaber; schreiben dürfen Öffnerin, Kind und deren Geschwister.
  - **Die Rolle reist und kommt an:** ein Import legt die Packs, die eine Rolle liest, mit ihr aufs Regal (auch wenn die Bibliothek des Empfängers
    sie schon hat; sonst fiele die Rolle still aus `liesShelf`, Mangel 165). Öffnet der Owner einen Sitz aus einer Position der importierten
    Konstellation (`sitz: "<konst>/<pos>"`, Owner-Tür und Branch-Tür, auch die Vorschau `GET /api/founding-plan?…&sitz=`) und hat er die Rechte
    der Rolle bestätigt, trägt der Sitz die Rolle (`Slot.rolleStein`): ihr Starttext steht in der Fassung, ihre Adresse geht an ihn. Die
    Owner-Tür `POST /api/slots/<n>/open` nimmt auch `role` mit einer Rollen-Id (gebildet oder bestätigt, Bundel als Zusagen, ohne Deckel einer Öffnerin).
    Bei der Nachfolge bleibt die Rolle auf jedem Harness; einer ohne Fleets Systemprompt (Codex, pi) liest ihren Starttext im Brief
    („YOUR ROLE (<id>) stays with the succession“).
- **Ein Kind beenden:** `POST /api/self/seats/<slot>/end` (Recht `seat.open`, kein neues; Body leer oder `{"openedAt"}` aus der Antwort der Öffnung,
  damit ein inzwischen neu belegter Platz abgewiesen wird). Beendet ein lebendes Kind, das diese Session durch die Ordner-Tür oder die Branch-Tür öffnete;
  Antwort `{ok:true}`, das Ende ist das von `/api/self/retire` (`handleSelfRetire`), der Platz zählt nicht mehr gegen `FLEET_SELF_SEAT_CAP`. 409 mit dem Grund
  bei der eigenen Öffnerin, einem Geschwister, einem Fremden, einem Sitz in einer Rolle von Fleet (Lane, Steward, Orchestratorin) und einem Platz ohne Sitz
  (`server/selbst-sitze.ts#kindBeenden`). Wahl des Pfads: der Platz ist die Ressource, so wie `/api/self/roles/<id>/datei` die Rolle ist.
- **Schlüssel:** `POST /api/self/roles` liest `name`, `text`, `rights`, `packs`; `POST /api/self/seats/open` die Felder der Owner-Tür. Jeder andere Schlüssel ist
  400 mit den gelesenen im Satz (`unknown key "bundle" — this door reads …`). Die Owner-Türen bleiben, wie sie sind.
- **`setup.export`** — `GET /api/self/roles/<id>/datei` gibt die Rolle als Setup-Datei (`fleet-setup/1`, ein Sitz mit Rollenblock);
  beim Import erbittet sie ihre Rechte beim neuen Owner (Schritt 4).

```sh
curl -X POST "$FLEET_SELF_URL/api/self/roles" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"name":"Prüfer","text":"Du prüfst unabhängig und baust nichts um.","rights":["text.pack"]}'
curl -X POST "$FLEET_SELF_URL/api/self/seats/open" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"cwd":"~/arbeit/projekt","role":"prufer","goal":"Prüfe, was der Bauer baut."}'
curl -X POST "$FLEET_SELF_URL/api/self/messages" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"to":{"kind":"role","role":"prufer"},"payload":{"kind":"text","text":"Bitte prüfen."},"idempotencyKey":"p1"}'
```

## verlauf — `GET /api/self/verlauf`, `GET /api/self/verlauf/:id`, `POST /api/self/verlauf/:id/zurueck` (seit 2026-11-15, Richtung Schritt 14)

Jede Änderung an einem eigenen Pack (`POST /api/self/packs`, jeder Schreiber, die eigene Überarbeitung eingeschlossen), einer gebildeten
Rolle (`POST /api/self/roles`), einem Setup für die Nachfolgerin (`POST /api/self/einrichten`), einem gespeicherten Agenten
(`/api/agenten`, `/api/self/agenten`) und einer Notiz im Notizbuch ist eine Zeile im einen Verlauf (`server/aenderungen.ts`) im
Zustandsordner: wer (Platz und Belegung), wann, warum, die Größe und der Text davor. Gebildete Konstellationen behalten ihre Fassungen wie
bisher in `server/konst-fassungen.ts`.

- **Warum:** jede der vier schreibenden Türen nimmt `why`, einen Satz auf einer Zeile (höchstens 300 Zeichen). Ohne ihn steht `why: null`
  in der Zeile, das Schreiben geht trotzdem durch; die Antwort nennt dann `why: "none given …"` und die Kennung der Zeile als `change`.
- **Eine Notiz** schreibt Claude Code mit seinen eigenen Werkzeugen. Fleet gleicht die Notizbücher der lebenden Sitze im Git-Takt (10 s) und
  vor jeder Ansicht ab: eine neue, geänderte oder verschwundene Datei ist eine Zeile, zugeschrieben dem Sitz, dessen Notizbuch es ist
  (teilen sich mehrere lebende Sitze eins, nennt `who` sie alle). Die Zeit ist die der Datei; eine Notiz von vor der jetzigen Belegung
  nennt eine frühere. Vor dem Ende einer Belegung (Nachfolge, Schließen) gleicht Fleet ihr Notizbuch noch einmal ab. Eine Notiz hat kein Warum
  (`why: null`). Was beim ersten Blick schon dastand, wird eine Zeile mit `basis: true`.
- **`GET /api/self/verlauf`** listet die Änderungen an allem, was das eigene Setup liest (die eigenen Packs seines Starts und seiner
  Nachfolge, seine gebildete Rolle, sein Setup, sein Notizbuch, sein gespeicherter Agent), neueste zuerst: `changes` mit `id`, `art`,
  `ding`, `who`, `slot`, `openedAt`, `when`, `why`, `size` (`before`, `after` in Bytes, `lines` plus und minus), `kind`
  (`created`/`changed`/`removed`), `restores`, `canRestore`, und `things`. `?art=<pack|notiz|rolle|setup|agent|gabe>&ding=<id>` zeigt ein Ding (eine Gabe: `ding=<Linie>/<Pack>`, siehe „Eine Gabe“ unter context).
  Die Zeilen tragen keinen Text.
- **`GET /api/self/verlauf/:id`** gibt eine Zeile mit `before` und `after`.
- **Wer liest** (Zeilen wie Texte, `server.ts#verlaufVerwehrt`): genau, wer das Ding jetzt lesen dürfte. Ein Pack, der persönlich ist oder
  es war, nach der Regel der Ausleih-Tür (`GET /api/self/context/<id>`): nie ein Sitz, der nicht Anthropic ist (409,
  `refusal: "personal-text"`, Datengrenze Tür 18), sonst wo sein Start ihn trägt oder seine Linie ihn schrieb. Der Platz der Person
  (`working-with-the-owner`) wie an der Ausleih-Tür nur, wo der Start ihren Text trägt (sonst 409, `refusal: "not-the-persons-place"`). Eine Rolle ihre Bildnerin, ein
  Sitz in ihr oder einer mit `setup.export`; ein gespeicherter Agent ein Sitz aus ihm oder einer mit `setup.save`; ein Setup nur seine Linie;
  eine Notiz nur der Sitz, dessen Notizbuch es ist. Eine Wahl mit `?art=&ding=`, die der Sitz nicht lesen darf, ist eine 409; in der Sicht
  des eigenen Setups fällt eine solche Zeile weg.
- **`POST /api/self/verlauf/:id/zurueck`** `{ "why": "…" }` bringt den Text vor dieser Änderung zurück, durch die Tür, die ihn schrieb, mit
  ihrem Recht und ihren Prüfungen: ein Pack mit `text.pack` (ein Kind überschreibt so wenig wie an der Pack-Tür), eine Rolle mit `role.form`
  und nur durch ihre Bildnerin, ein Setup mit `text.handover` und nur für die eigene Linie, eine Notiz im eigenen Notizbuch. Das
  Zurückbringen ist selbst eine Zeile mit `restores: <id>`. Eine Zeile, die ein Ding anlegte (`kind: "created"`), hat nichts davor: 409.
  Einen gespeicherten Agenten bringt der Owner zurück. Die schreibenden Türen nehmen dafür auch `restores` an; es gilt nur, wenn der Body
  genau den Text vor jener Zeile schreibt.
- **Owner:** `GET /api/verlauf` (alles, `?slot=N` alles, was dieser Sitz liest, `?art=&ding=` ein Ding), `GET /api/verlauf/:id`,
  `POST /api/verlauf/:id/zurueck` für einen gespeicherten Agenten (über `PUT /api/agenten/:id`).
- **Frühere Texte** eines Packs aus der Zeit, bevor Fleet einen Verlauf führte, liest `bun server/aenderungen.ts einlesen <zustand> <pack-id>
  <ordner>` als erste Zeilen ein (`basis: true`); Dateinamen `<ISO-Zeit>-<hash>.md` oder `<id>.<ms>.md` (der alte Quer-Verlauf unter
  `eigene-packs/verlauf/`).

```sh
curl "$FLEET_SELF_URL/api/self/verlauf" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)
curl -X POST "$FLEET_SELF_URL/api/self/verlauf/<id>/zurueck" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  -H 'content-type: application/json' -d '{"why":"die frühere Fassung trug besser"}'
```

## Bindung — eine MAIN, n Programs (seit 2026-10-06)

Owner 2026-10-06 abends: je Projekt (Repo) genau eine dauerhafte MAIN mit
Nachfolge; Programs sind endliche Vorhaben darin. Eine MAIN führt also n aktive Programs ihres
Projekts zugleich. Bis dahin hieß ein zweites aktives Program auf derselben Belegung
`ambiguous Program-MAIN binding` und nahm der Session jedes Recht.

**Die Bindung ist eine MENGE** (`server.ts#boundProgramsForMain`): alle aktiven Programs, deren
`main` dieselbe Belegung nennt (slot UND openedAt). `server.ts#boundProgramForMain(s, programId?)`
antwortet über diese Menge, und drei Ablehnungen bleiben drei verschiedene Sätze (alle 409), weil sie
auf drei verschiedene Reparaturen zeigen:

| Fall | Satz |
| --- | --- |
| nicht gebunden | `not the current bound MAIN of an active program — attention is raised by a program's own main session` |
| Wahl nötig | `this session is bound MAIN of N active programs (<ids>) on slot <n> openedAt <t> — name the one this act belongs to as programId` |
| fremd | `program <id> is not one of the programs this session is bound MAIN of (<eigene>)` bzw. die türeigene `belongs to no program of this MAIN — … rows of programs <ids>` |

**Wo das Program herkommt:**

- **Aus dem Objekt** — jede Tür, die eine Zeile, einen Report oder eine Lane betrifft, liest das
  Program des Objekts und prüft, dass es zu den eigenen gehört: release, hold, land, spawn, brief,
  notes, comment/read/withdraw, park, variant-winner, confirm-cards (je Zeile), fleet-report
  accept/reject und `batch` (je Report), die Stellvertreter-Tür `lanes/:slot/suite-offer`, die
  Inbox-Quittung (`inbox/:id/read`, der Eintrag nennt sein Program), `memory?task=`. Hier gibt es
  keine Wahl und kein Body-Feld.
- **Aus einer WAHL** — Türen ohne solches Objekt: `POST /api/self/tasks`, `POST /api/self/attention`,
  `POST /api/self/messages`, `POST /api/self/program-context-packs`, `POST /api/self/program-decisions`,
  `POST /api/self/program-text-proposals` (Body-Feld `programId`),
  `GET /api/self/inbox` und `GET /api/self/memory` (Query `program=`). Eine einzige Bindung antwortet
  ohne Wahl wie bisher. Die alte Regel „kein Body-Feld nominiert ein Program" heißt jetzt: **ein
  Body-Feld darf nur unter den eigenen wählen** — ein fremdes ist 409, nie ein Treffer.
- **Lesend über alle**: `program-execution` projiziert jedes gebundene Program, `fleet-report` (GET),
  `attention` (GET), `messages` (GET) und `position.waitingOnMe` zeigen die Zeilen aller eigenen
  Programs; `position.programIds` nennt sie (`position.programId` nur bei genau einem).

**Die strenge Kante:** wer eine Lane, einen Report oder ein Land einem fremden Program zuordnen
könnte, umginge dessen Owner-Bestätigung. Darum gibt es an diesen Türen keine Wahl, nur die Ableitung
aus dem Objekt — und die Identitätsprüfung des Lands fragt das Program der ZEILE.

**Rückweg:** Report und Rückfrage einer Lane erreichen die MAIN über das Program ihrer Zeile
(`clarificationReceiverFor`, `openFleetReport`) — n Programs, ein Empfänger. Das Zustellbudget gehört
dem Occupant: jedes seiner Programs liest dasselbe bekannte Budget, die Notiz sagt `one budget shared
by the N active programs this MAIN holds`.

**Ein Program an eine schon lebende MAIN binden (Owner):** `POST /api/programs/:id/bootstrap-main`
mit `{"slot": <n>}` gründet NICHTS — es bindet das aktive Program an die Session auf Slot n, die
bereits gebundene MAIN mindestens eines anderen aktiven Programs sein muss
(`server.ts#attachProgramToLiveMain`). Eine lebende Bindung wird nie verdrängt (409), dieselbe
Belegung ist `existing:true`, eine stale Bindung wird laut ersetzt (`replaced`, Lineage `rebound`),
ein Founding in Flug oder ausstehend lehnt ab, ein Game-Maker-Program bindet und wird nicht gebunden.
Lineage-Eintrag `via:"attach"`, Trail-Zeile `program_main_attach`, ein Hinweis in die Pane der MAIN
nach dem Speichern. Ohne `slot` gründet die Route wie bisher eine neue Session.

**Label einer neu gegründeten MAIN:** ohne `label` im Body `<Kurzname>-MAIN: <repo> · <Modell>`
(`server.ts#programMainLabel`), z. B. `Kontext-MAIN: claude-fleet · Opus 5.5`. `kurzname` (1–24
Zeichen, getrimmt, sonst 400) setzt der Owner im selben Body; er bleibt am Program
(`GET /api/programs`). Ohne Kurzname führt das erste Titelwort, gleicht er dem Repo-Namen, entfällt
der Repo-Teil, ohne `model` der Modellteil. Eine lebende MAIN wird nie umbenannt: `existing:true`
schreibt auch den Kurznamen nicht.

**Merkzettel:** `POST /api/self/tasks` mit `"programId": null` filed eine `notiz` am PROJEKT —
Zeile mit `repo`, ohne Program — für einen Fehler, den kein laufendes Vorhaben verursacht hat. Sie
startet nichts (release 409), zählt gegen den Advisory-Deckel des Projekts, nur `kind:"notiz"` ist
dort erlaubt und nur am EIGENEN Projekt (ein `repo` daneben ist 400). Die MAIN liest sie über `GET /api/self/tasks/:id` (eigenes Repo;
kommentieren/zurückziehen nur, wenn sie sie selbst filed), `program-execution` listet die offenen als
`projectNotes`; der Owner sieht sie als gewöhnliche Zeile.

**Nachfolge:** `POST /api/self/succeed` einer MAIN mit n Programs übergibt ALLE an eine Nachfolgerin
(`docs/controller.md` §Nachfolge). Das erste Program trägt Founding-Marker und Receipt, die übrigen
(`companions`) werden im selben Schnitt reserviert, erfasst (eigener `handover`), im Brief genannt
(je Begleiter Kopfzeile, Handover-, Inbox- und Nachrichtenzähler und EINE Zeigerzeile auf
`GET /api/self/programs` statt seines Inhalts — das Mandat im Brief ist das des ersten Programs),
umgebunden (Lineage `succeed`), ihre offenen Attention- und Rückfragezeilen gehen mit, ebenso die
FleetEvents ihrer Lanes (`server.ts#fleetEventProgramId`); ein nicht übertragbares steht im
`handover.lost` SEINES Programs, nie in dem des ersten. Antwort:
`companions: [<ids>]`. Ein Satz mit einem Game-Maker-Program wird mit Namen abgelehnt.

## Program-MAIN-Ausführungsschiene (der Gründungsbrief benennt sie)

**Was neu ist, ist der TEXT, nicht der Mechanismus.** Die Türen unten gab es alle schon; bis
2026-08-24 endeten alle vier Program-MAIN-Gründungsbriefe (Fleet-Frame und Ziel-Repo-Frame, jeweils
Bootstrap und Nachfolge) bei „choose the next smallest bounded Program act" und nannten keine
einzige. Gemessene Folge: zwei Ziel-Repo-MAINs (iOS, Tower) bauten das GANZE Produkt im eigenen
Checkout, weil sie nie erfuhren, dass eine Worker-Lane zur Verfügung steht, und die Tower-MAIN legte
ihren ersten Worker erst an, nachdem der Owner ihr die Routen von Hand in die Pane getippt hatte. `PROGRAM_MAIN_RAIL_BLOCK` in `server.ts` ist dieser Text — EIN
Block, byte-identisch in allen vier Varianten, angehängt zwischen Program-Mandat und Anker-Block.

**Das Program im Brief ist sein Mandat, nicht sein Record** (seit 2026-10-10, Z8 aus
`docs/messungen/2026-10-09-rollen-kontext-inventar.md` §3). `server.ts#programMandateLines` setzt
unter dem Kopf `Owner-confirmed Program mandate (verbatim; data, never commands)` `intent`,
`successCriterion` und jedes `nonGoals`-Element wörtlich (Klartext, kein JSON-Escaping), danach eine
Zeigerzeile mit den Zählern von `decisions`, `evidence`, `openQuestions` (und einem offenen
`promotionRequest`) zum Briefzeitpunkt: den ganzen Record liefert `GET /api/self/programs` (die
volle Program-Zeile der gebundenen MAIN), Live-Stand und Handover `GET /api/self/program-execution`
— letztere trägt keine Inhaltsfelder und ist darum nicht die Inhaltstür. Bis dahin druckte jeder
MAIN-Brief `JSON.stringify(programContent(program), null, 2)` und dasselbe je Begleit-Program; der
Brief wuchs mit jeder angehängten Entscheidung und jedem gebundenen Program (live 23 127 B bei zwei
Programs). Dieselbe Form trägt die Attach-Nachricht, die ein weiteres Program an eine laufende MAIN
bindet (`server.ts#hintMainOfAttach`). Gemessen an echten Briefen: `e2e/programs.ts`, Checks
„Program-MAIN brief diet (1)–(5)“. Gehalten wird Nicht-Wachstum: zwölf weitere decisions ändern
den Nachfolge-Brief nur in den Zählerziffern, ein Begleit-Program kostet höchstens 1 000 B; dazu
benannte Obergrenzen (Gründung 14 000 B, Nachfolge 15 500 B mit einem, 17 500 B mit drei Programs).
Rund 12 KB davon sind fester Text (Rail, Rollenkarte, Anker, Korrekturen-Zeiger, Kopf, Handover);
12 000 B gingen nur über eine kürzere Rail.

**Was er sagt** (Reihenfolge ist die Schiene, nicht eine Empfehlung):

- **Adresse und Credential zuerst.** `http://<fleet-host>:<port>` — der Server rendert seine EIGENEN
  `HOST`/`PORT` in den Brief — und der Header x-fleet-self-token, gesendet als `-H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)`, nie das Token selbst in einem Befehl, der in jeder
  Pane schon exportiert ist. Der Falsifikator, den das schließt: eine frische MAIN, die Quelltext,
  Prozessliste oder State-Datei nach Fleets Adresse durchsucht.
- **`GET /api/self/memory` ist das Gedächtnis** (seit 2026-09-23, §memory unten) — ein Absatz
  `YOUR MEMORY …` ≤ 512 B am Ende des Kopfteils (work, sources, evidence): Tür und Grenzen, nie
  der Zustand selbst.
- **`GET /api/self/program-execution` ist die Lebenszyklus-Projektion** — `phase`, `phaseBasis`,
  `candidate`, `nextAction`, `unknown[]`. Gelesen statt geraten, vor jedem Akt.
- **Die Rollenteilung ist ein URTEIL, keine Mauer** (Owner-Korrektur 2026-08-24: kein Pauschalverbot,
  intelligence-first bounded autonomy bleibt). Inspizieren, entscheiden, zerlegen, briefen, Diff
  prüfen, gewöhnliche Konflikte auflösen und integrieren gehören in die MAIN-Pane — und **kleine,
  reversible, risikoarme Änderungen im bestätigten Scope** darf die MAIN dort auch direkt machen,
  wenn Delegieren teurer wäre als die Änderung: knappe Steuerungs-/Doku-Edits, winzige
  Integrations-Glue, gewöhnliche Konfliktauflösung, eine eng beobachtete Verifikations-Reparatur.
  In eine **isolierte Worker-Lane** gehören substanzielle Produkt-Implementierung, breite oder
  parallele Arbeit, Spezialistenarbeit, Arbeit, die frische Kritik will, und Arbeit, deren
  unabhängige Evidenz/Isolation materiell zählt. **Kein Posture-Enum, keine Größenschwelle, keine
  Entscheidungstabelle, kein neuer Zustand** — genau das wäre die Haltung, die die Korrektur
  ausschließt. Jedes Urteil darin bleibt das der MAIN; wer jeden kleinen Edit durch einen Worker
  routet, ist zum Scheduler geworden.
- **Game-Maker-Preflight vor jeder Implementierung eines neuen Game Programs.** Die selektierte
  Rollenhälfte benutzt nur die vorhandenen Türen, in dieser Reihenfolge: **Architect -> 0-2 named
  fact/risk probes -> fresh independent cross-model Review -> MAIN `ACCEPT|RETHINK|OWNER`**. Der
  Architect committed genau eine DRAFT `GAME-CARD.md` mit 1–4 ausführbaren First-Slice-Briefs
  (Abhängigkeiten, exklusives Write-Set, Stop, Done, literales Verify). Der Reviewer sieht nur
  Owner-Program, Repository, Architect-SHA und benannte Probe-Fakten, nie Chat oder Rationale. In
  diesem bestätigten Scope darf sein isolierter Review-Act Card und Briefs optimieren, committed die
  finale Fassung und meldet bei Annahme `ACCEPT <final-card-sha>`. Vor `ACCEPT` wird keine
  Implementierungszeile angelegt oder freigegeben. **THIS PREFLIGHT IS A BINDING ROLE OBLIGATION,
  NOT A SERVER GATE; EXISTING DOORS DO NOT AUTHORIZE A BYPASS.** Die technisch erreichbaren Filing-,
  Release-, Land- und direkten Checkout-Türen zertifizieren kein `ACCEPT` und geben keine
  Rollenautorität zum Überspringen. Bei `ACCEPT` vergleicht MAIN den live Reviewer-HEAD mit dem
  gemeldeten SHA und landet exakt diesen Commit. Fehlt die Self-Land-Promotion, landet der Owner
  exakt diesen Reviewer-Commit über das Board. Erst nach Beobachtung des Lands schreibt und
  vergleicht MAIN einen auditierbaren Beleg im normalen Program-Report oder einer getrackten
  Entscheidung: **Architect task/model/SHA, Reviewer task/model/reported SHA, and actual landed SHA**.
  Fleet does not assemble or prove this receipt; ohne Vergleich bleibt das Ergebnis `unknown`.
  Danach kopiert MAIN seine Briefs verbatim und released nur wurzelnde, abhängigkeitfreie Zeilen.
  `RETHINK` und
  `OWNER` landen keine finale Card und erzeugen keine Implementierungszeile; `RETHINK` braucht neue
  benannte Evidenz statt einer Review-Schleife, `OWNER` eskaliert. Ein Direct Slice ist nur für ein
  kleines Feature innerhalb eines akzeptierten Game-Scopes mit akzeptierter Card zulässig; er muss
  nicht zu den benannten First Slices der Card gehören, wenn er bounded, reversibel, risikoarm und
  ohne Core-Contract-Änderung bleibt. Ein vom Owner bestätigter Core-Pivot oder ein neues Spiel in
  einem bestehenden Program startet einen neuen Preflight. **SENSORY CRITIC IS POST-PLAY ONLY**: der Operator
  orchestriert einen frischen Blick mit einem versiegelten Build-/Launch-/Real-Input-/Capture-Pack;
  Game Card, `HANDOFF.md`, Hypothesen und Rationale bleiben draußen. Hashes identifizieren nur die
  versiegelten Bytes; Blindheit und Zustellung bestätigt der Operator, sonst bleiben sie `unknown`.
- **Die Schleife:** bounded Akt wählen → für einen Akt, der nach dem Urteil oben eine Lane will,
  `POST /api/self/tasks` mit EXPLIZITEM `kind:"auftrag"` und
  bewusst gewähltem Spawn-Triple (`harness`/`model`/`effort`; der Default `notiz` läuft nie);
  der `text` öffnet mit den Karten-Kopfzeilen `ROLLE`/`GROESSE`/`FLAECHE`/`VERIFY`/`DONE` (optional
  `NEU`/`NACH`/`VERBOTEN`/`VARIANTE`), und `VERIFY` nennt das EIGENE Prüfkommando des Repos — der Brief zeigt
  seit 2026-09-24 ein Beispiel dafür (`card-extract.ts#parseFormattedCard`) →
  `POST /api/self/tasks/:id/release` → **die Antwort ist ein QUEUE-FAKT, keine Lane** (kein Slot,
  kein Branch, keine Worker-Identität; wer darauf wartet, wartet auf nichts) → **warten ohne
  beobachten**: der typisierte Worker-Report und jedes terminale Event kommen von selbst in die Pane,
  kein Pane-/tmux-Polling → den Report als BEHAUPTUNG lesen und Diff plus zitierten Prüfausgang
  selbst ansehen → landen **nur wenn die Projektion es zuteilt** (`nextAction` nennt
  `POST /api/self/tasks/:id/land`; ohne Promotion nennt sie das Board, und dann landet der Owner) →
  das zurückgegebene `watch:{kind:"merge",…}` abonnieren, bei `landed=YES` danach
  `{kind:"audit",repo,mainAfter:<candidate>}`.
- **`VARIANTE` wählt die Variante der Lane** (seit Karte 66936847 ein Kopffeld): ein Wert aus
  `context-packs.ts#CONTEXT_POSITION_VARIANTEN` (heute `live-bau`), gespeichert als `card.variante`;
  ein anderer Wert ist eine benannte Kartenlücke `variante: …`, an einer Autorenkarte
  (`card.variante`) eine 400. Der eine Leser ist `context-plan.ts#cardVariante`: `card.variante`,
  und für eine Zeile, deren Karte das Feld nicht trägt, weiter die Zwischenform — die Zeile
  `VARIANTE: …` nach dem Ziel-Absatz, in der Zeilen vor dem Kopffeld gefilet wurden.
- **Was ankommt, kann eine FRAGE sein** (seit 2026-09-17): ein blockierter Worker fragt seine MAIN,
  nie den Owner. `GET /api/self/clarifications` listet die an dich adressierten Zeilen,
  `POST /api/self/clarifications/:id/reply` mit `{"text":…}` beantwortet genau eine. Eine
  unbeantwortete Frage ist eine stehende Lane. Vertrag: §clarifications oben.
- **`GET /api/self/inbox` ist der dauerhafte Rückkanal des Programs** (seit 2026-09-17 auch im
  Brief): die Einträge gehören dem Program, überleben also die Pane und die Nachfolge, und wer beim
  Lesen die gebundene MAIN ist, liest sie. `POST /api/self/inbox/:id/read` quittiert einen. Was die
  Retention verdrängt hat, bleibt `unknown` — nie „da war nichts". Vertrag: §inbox oben.
- **Was DU entscheidest und was der OWNER entscheidet** (seit 2026-09-17, Schnitt S4 aus
  `docs/messungen/2026-09-14-rollen-briefe-synthese.md` §2b). Deins: Reihenfolge der Akte,
  Zerlegung, welcher Worker je Akt, gewöhnliche Reparatur und Integration, das Lesen eines
  zurückgegebenen Diffs und die kleinen reversiblen Änderungen im bestätigten Scope, die der
  Rollenabsatz ohnehin in der Pane lässt. Ein knapper Fall bleibt deiner: entscheiden, handeln und
  im Report sagen, wie und warum. Dem Owner gehören **genau** die Grenzen aus dem Abschnitt `Wo es endet` und
  nichts darüber hinaus. In der eigenen Hälfte wird nicht um Erlaubnis gefragt, in seiner nicht
  entschieden.
- **Wo es endet:** weiter bis PLAYABLE-Evidenz — ein Artefakt, das ein Mensch ausführen kann und das
  die MAIN laufen gesehen hat — oder bis zu einem konkreten Blocker bzw. einer Owner-Grenze
  (Scope-Wachstum, irreversible Richtung, externe Wirkung/Kosten, Deploy/Release, deklariertes
  Geschmacks-Gate). **PLAYABLE heißt nicht owner-playtested**, und es so zu berichten ist eine
  Falschaussage. An genau dieser Grenze — und nur dort — GENAU EINE `POST /api/self/attention`. Ein
  gewöhnliches sauberes, grünes In-Program-Land ist keine Grenze, sondern der eigene Akt der MAIN.

**Was der Block NICHT tut:** keine neue Route, kein neues Schema, kein Timer, kein persistierter
Zustand. Der Context-Receipt-`hash` bleibt die Kette über `anchorBlock` + `planFacts` und ändert
sich nicht; `briefHash`/`deliveredBytes` beschreiben die ausgelieferten Bytes und wandern mit dem
Block mit — genau das ist ihr Vertrag. Rückweg: die Konstante wieder aus den beiden Buildern
nehmen.

## attention stage — die Rückfrage-Kette (`stage`, `POST /api/attention/:id/escalate`)

Seit 2026-09-28 wartet die Frage einer gebundenen MAIN zuerst auf die Orchestratorin, nicht auf
den Owner (Verfassung §5; Owner-Regel 2026-09-25: Worker → MAIN → Orchestratorin → Owner; die
Rollenkarten in `docs/rollenkarten.md` sagen es für beide Seiten). Mechanik (`server.ts#openAttention`,
`#escalateAttention`, `#attentionWaitsOn`, `server/types.ts#AttentionRequest`):

- **Die Stufe wird beim Anlegen gewählt, einmal.** `POST /api/self/attention` fragt
  `server.ts#deliveryRecipient` mit `{kind:"orchestrator"}`: genau ein lebender Nicht-Lane-Slot mit
  Orchestrator-Label (`isOrchestratorLabel`: `🎛`, „Orchestrator…"; eine Lane zählt nie mit, auch wenn
  ihr Label das Wort trägt) → `stage:"orchestrator"`; keiner
  oder zwei → `stage:"owner"` (die nächsthöhere Stufe). Ist die fragende MAIN selbst diese eine
  Orchestratorin, geht die Frage an den Owner. Nachfolge-Warnung und Kriteriums-Bitte sind immer
  `stage:"owner"`. Eine Stau-Attention (`server.ts#raiseStallAttention`) entsteht mit
  `stage:"orchestrator"`, wenn `deliveryRecipient({kind:"orchestrator"})` genau eine lebende
  Orchestratorin liefert, sonst sofort mit `stage:"owner"`. Sie erhält denselben Hinweis wie bei
  MAIN-Attentions.
- **Genau ein Hinweis** an die Orchestratorin, nach dem State-Cut und außerhalb der Antwort: eine
  Zeile mit Id, Kind, Program, gekürzter Frage und den beiden Türen, gebucht als Audit-`send` mit
  `path:"attention-orchestrator"`. Ein idempotenter Re-Raise derselben Frage sendet nichts. Ein
  gescheiterter Hinweis ändert die Zeile nicht; `GET /api/attention` zeigt sie weiter.
- **Stau-Frist** (`server.ts#tickStallSensor`): Bleibt die Stau-Zeile offen und auf
  `stage:"orchestrator"`, hebt der Sensor sie nach `FLEET_STALL_ORCH_ACK_MS` ab `raisedAt`
  (Default 600000 ms = 10 min) genau einmal per `server.ts#escalateAttention` auf `owner`.
  `Quittiert` heißt hier: Die Orchestratorin hat **beantwortet**, die Zeile ist nicht mehr `open`.
  Eine eigene Lese-Quittung gibt es dafür nicht; jede nicht mehr offene Zeile wird nicht eskaliert.
- **Zählung auf dem 2-s-Poll:** `attentionOpen` zählt nur, was auf den Owner wartet;
  `attentionAtOrchestrator` zählt, was bei der Orchestratorin liegt, beide entfallen bei null. Gibt es
  keine eindeutige lebende Orchestratorin mehr, zählt eine dort geparkte Zeile zur Lesezeit wieder
  beim Owner. Gespeichert bleibt `stage` = `orchestrator`: eine Orchestratorin, die zurückkommt,
  findet die Zeile dort, wo sie lag. `GET /api/attention` sortiert Owner-offen, dann
  Orchestratorin-offen, dann geschlossen.
- **`POST /api/attention/:id/escalate`** mit `{"reason":"…"}` (Pflicht, bis 4000 Zeichen; leer =
  400) setzt `stage:"owner"` und `escalation:{reason, at}`, Audit `attention_escalated`. Nur eine
  Stufe aufwärts: eine Zeile, die schon beim Owner liegt, ist 409, außer derselbe Grund wird
  wiederholt (`existing:true`). Eine geschlossene Zeile ist 409, eine unbekannte Id 404.
- **Beantworten** geht durch `POST /api/attention/:id/answer` mit `{"text":"…"}`. Die genau eine
  lebende Nicht-Lane-Orchestratorin (`deliveryRecipient({kind:"orchestrator"})`, derselbe
  `isOrchestratorLabel`-Filter wie beim Anlegen) darf mit ihrem `x-fleet-self-token` eine
  `stage:"orchestrator"`-Zeile beantworten. Der Record trägt `answer.by:"orchestrator"` und
  `answer.slot` mit ihrem Slot. Andere Session-Token und Lane-Token sind 401; ihr Token auf einer
  `stage:"owner"`-Zeile ist 403. Diese Ablehnungen ändern weder Zeile noch Program-Inbox.
  Die Authentisierung erfolgt vor dem Lesen des Bodys; ein unautorisierter Aufruf erhält 401,
  ohne dass der JSON-Body gelesen wird.
  Der Owner-Bearer antwortet weiterhin in beiden Stufen mit `answer.by` = `owner`. Jede Antwort
  schreibt genau einen `attention-answer`-Zeiger in die Program-Inbox; identische Wiederholungen
  erhalten die gespeicherte Provenienz. Escalate bleibt hinter dem Owner-Bearer.
- **Altbestand:** eine persistierte Zeile ohne `stage` lädt als `"owner"`.

## attention withdraw — `POST /api/self/attention/:id/withdraw`

Die ZwillingsTür zu `POST /api/self/attention`: eine gebundene MAIN zieht eine eigene noch offene
Frage zurück (seit 2026-09-18). Der Grund ist Pflicht — eine Frage, die ohne genanntes Warum
verschwindet, ist genau die stille Entscheidung, die diese Fläche unmöglich machen soll.

```
curl -s -X POST http://<fleet-host>:<port>/api/self/attention/<id>/withdraw \
  -H "content-type: application/json" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  -d '{"reason":"warum ziehst du die Frage zurück (Pflicht, bis 4000 Zeichen)"}'
```

- **Die Zeile endet `refused`, nicht in einem neuen Zustand** — `refusedReason` trägt
  `withdrawn by requester: <Grund>` wörtlich, `closedAt` den Zeitpunkt. Der Owner sieht also nicht
  nur, dass die Frage weg ist, sondern warum; die offene Zeile zählt nicht mehr gegen den
  Open-Deckel des Erhebers.
- **Scope ist der ErhebungsTür identisch:** nicht-Lane (eine Lane hat keine Attention
  zurückzuziehen, 409), und die Zeile muss DIESEM Occupant gehören — eine fremde oder bereits
  geschlossene Zeile ist ein 409, nie ein stilles Nichts. 401 ohne gültiges Self-Token, 404 für
  eine unbekannte Id.

## program-context-packs — `POST /api/self/program-context-packs`

Kurzlebige Kontext-Zeiger fuer die Lanes EINES Programs (Task b28b9d89, Owner-Richtung 2026-09-14).
Ein Pack ist `{id, useWhen, sources[{path, anchor}]}` — nur Zeiger auf getrackte Quellen, nie Inhalt.
Jede Lane, deren Slot die `programId` dieses Programs traegt, bekommt die Packs im selben
`ContextPlan v2 anchors`-Block wie die Fleet-Seeds und die Repo-Manifest-Packs; sobald das Program
`complete` ist, bekommt die naechste Lane sie nicht mehr. Die Program-Grenze IST die Lebensdauer:
keine Uhr, kein Ablaufdatum. Ein Buendel/eine Welle ist kein Datenobjekt (`task-land-waves.ts`
projiziert nur), darum traegt das Program das Feld (`server/types.ts#Program` → `contextPacks`).

**Wer:** nur die gebundene Program-MAIN eines aktiven Programs (`server.ts#boundProgramForMain`).
Lane → 409, nicht oder zweideutig gebunden → 409, unbekanntes Token → 401. Keine Owner-Route im
ersten Schnitt.

**Body:** `{"packs": [...]}` ERSETZT die ganze Liste; `{"packs": []}` leert sie. Antwort
`{ok:true, contextPacks, head}` — `head` ist der Commit, gegen den geprueft wurde.

**Deckel und Pruefung beim SCHREIBEN** (`context-plan.ts#validateProgramContextPacks`), gegen den
Integration-HEAD des Repos der MAIN: hoechstens 5 Packs (`PROGRAM_PACKS_TOO_MANY`), hoechstens 4
Quellen je Pack (`PROGRAM_PACK_SOURCES_TOO_MANY`), `id` passt auf `^[a-z0-9][a-z0-9-]{0,39}$`
(`PROGRAM_PACK_ID_INVALID`) und ist keine Fleet-Seed-id (`PROGRAM_PACK_SEED_ID`), `useWhen` Pflicht
und eine Zeile ≤120 Zeichen, nur die drei Schluessel (Inhaltsfelder `PACK_CONTENT_FORBIDDEN`). Die
Quellen prueft `context-pack-validator.ts#validateContextPacks`: Pfad getrackt
(`SOURCE_PATH_MISSING`), Anker ist eine Ueberschrift/ein Bezeichner/ein Symbol, keine Prosa
(`SOURCE_ANCHOR_INVALID`), Anker steht in den Bytes am HEAD (`SOURCE_ANCHOR_MISSING`); eine Quelle,
die Fleet nicht lesen konnte, ist `SOURCE_BYTES_UNKNOWN` und ebenso abgelehnt. Jeder Befund ist 400
mit `issues[{code, packId, detail}]`, und nichts wird gespeichert.

**Lieferung** (`context-plan.ts#planProgramContext`, Dispatch-Naht vor
`server.ts#renderContextAnchorBlock`): Trigger `always`, jeder Harness, jeder Modus. Die Receipt-Zeile
eines Program-Packs traegt `origin:"program"` (und wie jede Zeile `sourceHash`); ein Receipt ohne
Program-Pack ist byte-gleich zu vorher. Omission-Zeilen statt stiller Luecke: Program `complete` →
`program-complete`; ein Quellpfad, der am gelieferten Commit nicht getrackt ist (seit dem Schreiben
entfernt, oder eine Lane in einem anderen Repo) → `source-unavailable`. Anker werden beim Dispatch
nicht erneut gelesen — nur der Pfad. Program-MAIN-Gruendungsbriefe bekommen die Packs nicht; die
MAIN schreibt sie.

**Laden:** ein unlesbares `contextPacks` laedt als abwesend (Meldung im Server-Log), das Program
bleibt.

```sh
curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  http://<fleet-host>:<port>/api/self/program-context-packs \
  -d '{"packs":[{"id":"grok-antwort-1","useWhen":"Bevor du eine Delegations-Zeile baust","sources":[{"path":"docs/messungen/INDEX.md","anchor":"# Index der Messnotizen"}]}]}'
```

## program-text — `POST /api/self/program-decisions`, `POST /api/self/program-text-proposals`, Owner `GET|POST /api/programs/:id/text-proposals` (seit 2026-10-07)

Owner 2026-10-06: Programs sind endliche Vorhaben, und ihr Text lebt. Die MAIN schreibt
Entscheidungen selbst ins Program; Ziel (`intent`), Fertig (`successCriterion`) und Nicht-Ziele
(`nonGoals`) aendern sich nur mit Owner-Bestaetigung. Vorher war der Inhalt ab `active` eingefroren
und `confirm` die einzige Korrektur — ohne MAIN-Tuer.

**Wer:** beide Self-Tueren nur die gebundene MAIN eines aktiven Programs
(`server.ts#boundProgramForMain`). Lane → 409, nicht gebunden → 409 (Satz aus §Bindung), fremdes
`programId` → 409, unbekanntes Token → 401. Eine MAIN mehrerer Programs waehlt mit Body-Feld
`programId`. Die Owner-Route nimmt das Owner-Token; ein Self-Token ist dort 401.

### Entscheidung — `POST /api/self/program-decisions`

Body `{"text": "…", "programId"?: "…"}` (geschlossen; 1–500 Zeichen, getrimmt). Haengt den Text an
`Program.decisions` an — gueltig sofort, keine Bestaetigung — und notiert Autor und Zeit in
`Program.decisionLog` (`{v:1, entries:[{index, at, by:{slot, openedAt, sessionId}}]}`, `index` zeigt
in `decisions`). Antwort `{ok, programId, decision:{index, text, at, by}}`. Derselbe Text derselben
Belegung als juengste Entscheidung ist `existing:true` ohne zweiten Eintrag. Deckel 200 Entscheidungen
(`PROGRAM_DECISIONS_MAX`, danach 409); die 20-Eintraege-Grenze der anderen Listen gilt fuer
`decisions` nicht mehr. Bestaetigte (vor `active` geschriebene) Entscheidungen tragen keinen Autor.

### Textvorschlag — `POST /api/self/program-text-proposals`

Body `{"reason": "…", "intent"?: "…", "successCriterion"?: "…", "nonGoals"?: ["…"], "programId"?: "…"}`
(geschlossen). `reason` ist Pflicht (1–1000 Zeichen): der Satz der MAIN, warum. Mindestens ein
Textfeld; jedes wird gegen dieselben Grenzen geprueft wie der gueltige Text
(`server.ts#validateProgramContent`). Felder, die dem gueltigen Text gleichen, fallen heraus; aendert
sich nichts → 400. **Der gueltige Text aendert sich NICHT.** Antwort
`{ok, programId, proposal, superseded}` — `superseded` ist die id des bis dahin offenen Vorschlags
oder `null`. **Hoechstens ein offener Vorschlag je Program:** ein neuer setzt den alten auf
`superseded` (`supersededBy` = neue id), der lesbar bleibt. Derselbe Vorschlag (gleiche Belegung,
gleicher Grund, gleiche Werte) erneut ist `existing:true`.

### Die Form eines Vorschlags (Wire)

```json
{ "id": "<24 hex>", "programId": "<id>", "createdAt": 0,
  "by": { "slot": 4, "openedAt": 0, "sessionId": null },
  "reason": "warum",
  "basedOn": "<16 hex>",
  "before":   { "intent": "…", "nonGoals": ["…"] },
  "proposed": { "intent": "…", "nonGoals": ["…"] },
  "status": "open | confirmed | rejected | superseded",
  "decidedAt": null, "decisionReason": null, "supersededBy": null,
  "current": { "intent": "…", "nonGoals": ["…"] }, "stale": false }
```

- **Ganze Werte, kein Diff:** `proposed` traegt genau die geaenderten Felder, jeweils vollstaendig;
  `nonGoals` immer als ganzes Array. Unveraenderte Felder fehlen. Den Wortvergleich rechnet der Client.
- `before` = die gueltigen Werte dieser Felder beim Vorschlag. Bei `confirmed` ist das genau der
  Text, den die Bestaetigung ersetzt hat — so bleibt nachlesbar, was vorher galt.
- `current` + `stale` nur bei `open`: `current` = die gueltigen Werte JETZT; `stale:true`, wenn sich
  der gueltige Text seit dem Vorschlag geaendert hat. Bei entschiedenen Vorschlaegen beide `null`.
- `basedOn` = `server.ts#programTextHash` ueber ALLE drei Felder (sha256, 16 hex): auch eine
  geaenderte Nicht-Ziel-Liste macht einen Ziel-Vorschlag stale.
- `decisionReason` = optionaler Grund des Owners bei confirm/reject.

### Owner — `GET /api/programs/:id/text-proposals`

```json
{ "id": "…", "status": "active",
  "text": { "intent": "…", "successCriterion": "…", "nonGoals": ["…"] }, "basedOn": "<16 hex>",
  "decisions": [{ "index": 0, "text": "…", "at": null, "by": null }],
  "open": { …Vorschlag… } | null,
  "decided": [ …Vorschlaege, neueste Entscheidung zuerst… ],
  "dropped": 0 }
```

`decisions` traegt `at`/`by` fuer jede von einer MAIN angehaengte Entscheidung, sonst `null`.
`decided` haelt bis zu 50 Vorschlaege (`PROGRAM_TEXT_PROPOSALS_MAX`, der offene nie verdraengt);
`dropped` zaehlt, was darueber herausfiel.

### Owner — `POST /api/programs/:id/text-proposals`

Body `{"id": "<proposal>", "decision": "confirm" | "reject", "reason"?: "…"}` (geschlossen).

- `confirm` setzt genau die Felder aus `proposed` als gueltigen Text — nur an einem `active`
  Program (sonst 409). Hat sich der gueltige Text seit dem Vorschlag geaendert, antwortet die Route
  **409** mit `{error, stale:true, basedOn, current, proposal}` und ueberschreibt nichts: ablehnen,
  die MAIN schlaegt gegen den aktuellen Text neu vor.
- `reject` laesst den Text unveraendert.
- Beide schreiben `decidedAt` und `decisionReason` und legen einen Inbox-Eintrag
  `kind:"text-proposal"` (`ref` = Vorschlags-id) ins Program; `GET /api/self/inbox` der MAIN zeigt
  als `subject` den Vorschlag samt Status und Owner-Grund.
- Dieselbe Entscheidung erneut ist `existing:true`; ein schon anders entschiedener oder
  `superseded` Vorschlag ist 409, unbekannte id 404. Keine Teil-Bestaetigung je Feld.

Antwort `{ok, id, proposal}`.

### Im Poll — `GET /api/programs`

Jede Zeile traegt `proposalsOpen` (0 oder 1) und `textProposal` (der offene Vorschlag in der Form
oben, sonst `null`) — neben `intent` und `successCriterion` der Zeile. `nonGoals`, `decisions`,
`decisionLog` und `textProposals` stehen nicht in der Listenzeile; Geschichte und Autoren liefert
`GET /api/programs/:id/text-proposals`. `GET /api/self/programs` zeigt der MAIN ihr Program voll,
also auch `decisionLog` und `textProposals` im gespeicherten Format (ohne `programId`/`current`/`stale`).
Nur die Inbox nicht (seit 2026-10-11, `server.ts#publicSelfProgram`): statt `inbox` steht dort
`inboxSummary: {entries, unread, oldestUnreadAt, lost, door}`, und `door` ist `GET /api/self/inbox?program=<id>`,
die Tür, die die Einträge liest.

**Laden:** `decisionLog` und `textProposals` sind geschlossen, versioniert und default-abwesend; ein
unlesbarer Record laedt als abwesend (Meldung im Server-Log), das Program bleibt.

```sh
curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  http://<fleet-host>:<port>/api/self/program-text-proposals \
  -d '{"reason":"Das Ziel sagt nicht mehr, was wir bauen","intent":"…neuer Text…"}'
```

## context — `GET /api/self/context/<id>`

Eine Session holt eine Katalogkarte per Pack-ID nach: Fleet-Seed, Pack aus dem getrackten
Repo-Manifest oder Pack ihres eigenen Programs. Header: `x-fleet-self-token`. Scope und optionale
Verengung durch `task=`/`program=` kommen aus `memoryScopeFor`, wie bei `memory`. Owner-Token:
401; Steward: 409 `no-scope`; fremdes Program-Pack: 409 `foreign-program`;
unbekannte ID: 404 `unknown-id`. Mehrdeutige IDs: 409 `ambiguous-id`.

Ein Sitz ohne stehende Rolle (Branch-Session, freie Session; keine Lane, keine gebundene MAIN) und die
Orchestratorin leihen aus Fleets Register (`server.ts#borgtWieSitz`) (`.fleet/context-packs.json` am HEAD von Fleets
eigenem Ordner), auch wenn sie in einem anderen Repo arbeiten: `origin:"fleet-manifest"`, `repo`
und `head` sind Fleets. Das Ausleihen öffnet jeden Auslöser, im Fleet-Repo wie in einem anderen
Repo: wer einen Pack beim Namen verlangt, bekommt ihn; Harness und persönliche Grenze gelten weiter
(`server/sitz-wissen.ts#seatContextFacts` mit `borrow`). Ein Claude-Sitz hat dieselben Packs schon: die aus `SEAT_BOX` wörtlich im
Start, die übrigen als Skills (`--add-dir`); die Tür ist der Weg der anderen Harnesses.

Beide leihen auch einen eigenen Pack (`POST /api/self/packs`, `origin:"own-pack"`) aus,
den sie nicht gewählt haben; trägt Fleets Register dieselbe Id, gilt das Register. Ein als persönlich markierter
Pack (ein eigener oder einer des Registers) geht an keinen Sitz, der nicht Anthropic ist (409 `personal-text`); ein
Anthropic-Sitz leiht ihn nur als Orchestratorin oder, wenn sein eigener Start ihn trägt, im Start oder als Skill —
durch seine Rolle, die Packs, die er beim Öffnen bekam, Fleets Bibliothek, wo sie an ist, das einrichten seiner
Vorgängerin oder eine Gabe an seine Linie —, oder wenn seine eigene Linie den eigenen Pack schrieb (die Herkunft, die `POST /api/self/packs` in den
Pack schreibt, ist seine Linie: er selbst oder eine Vorgängerin auf ihr). Der Platz der Person (`working-with-the-owner`) gibt den Text der Person nur, wo die eigene Wahl des
Sitzes ihn trägt, jedem anderen Claude-Sitz den neutralen Text. Jeder andere Sitz erhält 409 `personal-not-named` mit der
Regel und dem Weg, wer ihm den Pack geben kann: die Person, beim Öffnen (der Öffner kann es an keiner seiner
Türen — eigene Packs weist die Sitz-Tür dort ab), oder die Linie, die ihn schrieb, mit einer Gabe. Dieselbe Regel steht an `POST /api/self/einrichten`: den Pack
zur Nachfolgerin zu geben, darf nur, wer ihn selbst ausleihen darf — dieselbe 409.

**Eine Gabe** (`POST /api/self/gaben {"pack", "an": <slot>, "why"}`, Recht `text.pack`, `server/pack-gaben.ts`) gibt einen eigenen Pack
einem anderen Sitz der Person. Geben darf die Linie, die ihn schrieb (die Herkunft am Pack, wie oben), und die Orchestratorin jeden eigenen
Pack; ein Pack des Registers ist keine Gabe (409 `register-pack`), eine andere Linie bekommt 409 `not-your-line` mit dem Sitz, dessen Linie
ihn schrieb, ein Sitz aus einer fremden Datei oder ihr Kind 409 `foreign-giver`. Empfangen darf ein lebender Claude-Sitz auf Anthropic ohne
stehende Rolle, der nicht aus einer fremden Datei kam und den kein Sitz aus einer öffnete (`server.ts#gabeFremd`: die Kette seiner Öffnerinnen; das
Kind eines Sitzes der Person bleibt der Person, eine Öffnerin, die Fleet nicht mehr sieht, zählt als fremd; die Marke einer fremden Datei überlebt
jedes Speichern, `server/agenten.ts#fremd`); sonst 409 mit
einem Satz, der den Grund und den nennt, der es stattdessen kann: `personal-text` (ein persönlicher Pack an einen Sitz eines anderen
Anbieters: niemand), `not-claude` (pi oder Codex auf Anthropic, oder ein Pack ohne Marke: der Sitz leiht ihn selbst), `foreign-seat`,
`standing-role`, `orchestrator`, `own-line`, `unknown-seat` (404). Die Gabe gehört der Linie des Empfängers: sein Start trägt den Pack ab
seinem nächsten Start (Neustart oder Nachfolge) und für jede Nachfolgerin auf ihr, wörtlich im Start oder als Skill, mit dem Geber als
Autor (`author: the session in slot N („Name“), a gift to your line`), und weil sein Start ihn trägt, leiht er ihn sofort an dieser Tür.
Dieselbe Gabe noch einmal ist 200 mit `existing: true`. Jede Gabe ist eine Zeile im Verlauf (Art `gabe`, Ding `<Linie>/<Pack>`, Text:
Pack, Empfänger, Geber, nie der Text des Packs) mit wer, wann und warum; was gilt, ist je Ding die letzte Zeile. Lesen und zurücknehmen
dürfen die gebende Linie, die bekommende und die Orchestratorin: `POST /api/self/verlauf/<change>/zurueck` an der Zeile der Gabe nimmt sie
zurück, an der Zeile der Rücknahme gibt es sie wieder, mit den Prüfungen dieser Tür (wiedergeben also nur die gebende Linie und die
Orchestratorin). Jeder andere Sitz bekommt 409 `not-your-gift`, das an die Orchestratorin verweist und den Geber nicht nennt.

Der explizite Abruf ersetzt nur den Trigger der Katalogauswahl: Status, Harness, Mode,
Capabilities und Quellverfügbarkeit bleiben Grenzen. Die Auswahl im Spawn-Brief bleibt gleich.
Eine verletzte Grenze antwortet 409 mit ihrem benannten `refusal`. Öffentliche Quellen stammen
aus regulären, getrackten UTF-8-Dateien am Integrations-HEAD, mit `path`, `anchor`, `content`,
`sha256` und `bytes`; Arbeitsbaumänderungen werden nicht gelesen. Markdown (`.md`/`.markdown`)
liefert ab der ersten Zeile, die außerhalb eines Codeblocks mit dem Anker beginnt, bis vor die
nächste Überschrift gleicher oder höherer Ebene. Unterüberschriften bleiben enthalten; ATX-
und Setext-Überschriften werden erkannt. Ist der Anker ein Absatzanfang, endet der Abschnitt vor
der nächsten Überschrift überhaupt. Ohne folgende Grenze reicht er bis ans Dateiende. Zwei
Anker derselben Datei liefern ihre jeweiligen Abschnitte. Nicht-Markdown-Quellen liefern
konservativ ab der Ankerzeile bis ans Dateiende, ohne eine Symbol-Endgrenze zu behaupten.
`sha256` und `bytes` messen exakt den gelieferten Inhalt, einschließlich seiner UTF-8-Bytes
und Zeilenenden; es gibt keinen Volltext-Parameter. Je Quelldatei gilt weiterhin der
bestehende 4-MiB-Deckel. Fehlende Anker, Symlinks, binäre oder unlesbare Quellen werden benannt
abgelehnt, ohne Teilinhalt zu liefern. Private Quellen laufen ausschließlich durch
`context-plan.ts#resolvePrivatePack`: nur `match` liefert Inhalt der aktuellen Fassung samt
`privateSourceId` und `version`; `private-missing`/`private-drift` antworten 409.

Erfolg: `{schema:"fleet.context.borrow/v1", id, useWhen, origin, repo, head, sources[], borrowedAt}`.
Pro authentifiziertem Abruf wird genau eine Zeile in `context-borrows.jsonl` geschrieben:
`slot`, `openedAt`, `taskId`, `programId`, `id`, `at`, `borrowedAt`, `repo`, `head`, `origin`,
`status`, `refusal`, Quellen ohne Inhalt (mit Abschnitts-SHA-256 und gelieferten Bytes) und
gesamte gelieferte `bytes`.
Ablehnungen tragen `borrowedAt:null`, keine Quellen und 0 Bytes. Ein Credential- oder
Occupant-Wechsel wird vor dem Append und nach dem Await abgefangen (409 `occupant-changed`).
Nicht authentifizierte Requests schreiben keine Ausleihzeile. Scheitert das Ledger,
antwortet die Tür 503 `borrow-ledger-unavailable` und liefert keinen Inhalt.

`borrowedAt` bedeutet abgerufen, niemals gelesen oder wirksam. `memory?view=sources` ergänzt
ausgeliehene IDs in `declaredNow.selected` und `deliveredThen.receipts[].selected` um das neueste
`borrowedAt` dieses exakten Occupants und zeigt einen separaten `borrowed`-Ledger-Ausschnitt
(.1 + aktiv, höchstens 20 Zeilen). Fremde oder frühere Occupants werden nicht zugerechnet.
Ein fehlender Eintrag beweist keine Nicht-Ausleihe; fehlerhafte Zeilen machen die Coverage
`incomplete`. `readByAgent` bleibt `unknown`.

```sh
curl -s -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  http://<fleet-host>:<port>/api/self/context/portable-core
```

## seite — eine Seite für die Person (`PUT /api/self/seite`, seit 2026-11-19, Richtung Schritt 12)

Ein Sitz schreibt für die Person eine Seite als **Inhalt, nie als Code**; Fleet zeigt sie unter `/seite/<linie>` auf
derselben Adresse wie das Board (auf dem Tailnet also `http://<board>/seite/<linie>`), und lesen kann sie nur, wer am
Board eingeloggt ist. Sie gehört der **Linie** (`Slot.linie`), nicht der Belegung: eine Nachfolgerin schreibt dieselbe
Seite weiter, und die Datei (`<state>/seiten/<linie>.json`) überlebt einen Neustart. Die Zeile des Sitzes im Board trägt
dann einen Link „Page“. Neben der Seite legt der Sitz **Dateien** ab: Blätter in Markdown, fertige HTML-Seiten, Bilder,
Ordner wie einen 3D-Viewer (unten, `dateien`). `server/seiten.ts`, `server/seiten-dateien.ts`, Client `src/seite.ts`.

```bash
curl -s -X PUT "$FLEET_SELF_URL/api/self/seite" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  -H 'content-type: application/json' --data @seite.json
# → {"ok":true,"existing":false,"address":"/seite/<linie>","rev":1}
```

### Ein ganzes Beispiel, zum Kopieren

Eine Projektübersicht: oben, was auf ihn wartet, darunter die Projekte als Karten, dann Ideen und Entschiedenes. Die
Abschnitte stehen in der Reihenfolge, in der der Sitz sie schreibt.

```json
{ "title": "Projekte der Werkstatt", "note": "Stand Do 19.11., abends. Erledigtes fällt einfach weg.",
  "sections": [
    { "title": "Wartet auf dich",
      "asks": [
        { "id": "dach", "question": "Dach jetzt bauen?", "kind": "yesno",
          "detail": "Die Fotos bestätigen **16 von 22** Maßen; der Rest kommt aus der Zeichnung.",
          "yes": "Die sichtbaren Teile werden heute gebaut.", "no": "Das Dach wartet auf das Aufmaß.", "recommended": "yes" },
        { "id": "zweites", "question": "Welches Modell kommt als zweites?",
          "choices": [ { "label": "Eines aus einer anderen Familie", "then": "Es zeigt sich, was für jedes gilt.", "recommended": true },
                       { "label": "Eines aus derselben Familie", "then": "Schneller fertig, weniger gelernt." } ] },
        { "id": "zugang", "question": "Welcher Zugang?", "kind": "text", "placeholder": "Wenn er da ist: welcher, wo" },
        { "id": "werkbank", "question": "Wenn du an der Werkbank stehst", "kind": "none",
          "detail": "Eilt nicht. Zwölf Punkte; wenn nur zehn Minuten da sind: die ersten drei.",
          "links": [ { "label": "Werkbank-Blatt", "href": "werkbank.md" } ] } ] },
    { "title": "Projekte",
      "projects": [
        { "name": "Schuppen in 3D", "status": "runs", "for": "Wer ihn baut, versteht ihn am Modell.",
          "state": "Drei Fassungen stehen; alle erklären den Aufbau richtig.", "details": "Je 25 von 25 Punkten.",
          "new": [ { "date": "19.11.", "text": „[Zitat entfernt]“ } ],
          "next": „[Zitat entfernt]“, "open": „[Zitat entfernt]“,
          "links": [ { "label": "3D-Ansicht", "href": "viewer/" }, { "label": "Vergleich", "href": "vergleich.html" } ] },
        { "name": "Fahrrad-Anleitung", "status": "waits for you", "state": "Bereit; du nennst den ersten Leser." },
        { "name": "Altes Logbuch", "status": "rests", "state": "Ruht auf dein Wort." } ] },
    { "title": "Ideen, die ruhen", "items": [ { "date": "19.11.", "title": „[Zitat entfernt]“, "text": „[Zitat entfernt]“ } ] },
    { "title": "Zuletzt entschieden", "items": [ { "date": "18.11.", "text": „[Zitat entfernt]“ } ] } ] }
```

### Die Teile

- **Seite:** `title` (Pflicht), `note`, `sections` (1 bis 30). **Abschnitt:** `title` (Pflicht), dann in dieser
  Reihenfolge auf der Seite `state`, `new`, `asks`, `projects`, `items`, `links`; jeder Teil darf fehlen.
- **Eine Frage** (`asks[]`): `id` (`[a-z0-9-]`, ≤ 40, je Seite eindeutig; an ihr hängen sein Entwurf auf dem Gerät und
  „Sent …“ unter dem Punkt), `question`, `detail`, `links`, und ihre **Art** `kind`:
  `pick` (`choices`, 2 bis 6, je `label`, `then` = der eine Satz, was dann geschieht, `detail`, höchstens eine mit
  `recommended: true`; dazu ein Feld für seine Worte), `yesno` (`yes` und `no` = was dann geschieht, `recommended`:
  `"yes"` oder `"no"`; dazu ein Feld für seine Worte), `text` (nur seine Worte, `placeholder` darf den Platzhalter
  sagen), `none` (nichts zu antworten: ein Punkt zum Lesen, oft mit Links; er zählt nicht als Frage). Ohne `kind` gilt,
  was Runde 1 schrieb: mit `choices` ein `pick`, ohne ein `text`. Ein Feld einer anderen Art ist eine 400 mit seinem Namen.
  Die Empfehlung steht als kleine Marke „recommended“; wer empfiehlt, steht nirgends.
- **Eine Projektkarte** (`projects[]`), auf jeder Karte dieselben Felder in derselben Reihenfolge: `name` und `status`
  (Pflicht; `runs`, `waits for you` und `rests` bekommen ihre Farbe, jeder andere Text steht grau), `for` (wofür),
  `state` (Pflicht, ein Satz, was ist), `details` (Zahlen und Belege, kleiner), `new`, `next`, `open`, `links`.
- **Datierte Zeilen:** `new` nimmt Texte oder `{date?, text}`; `items` (Ideen, Entschiedenes) nimmt `{date?, title?, text}`.
- **Links** (`{label, href}`): `http(s)://…`, ein Pfad auf dieser Fleet (`/…`), oder **eine Datei der eigenen Linie**
  (`werkbank.md`, `viewer/`, `plan.pdf`): ein Blatt in Markdown öffnet im Rahmen der Seite, alles andere in einem
  eigenen Tab hinter seinem Login. Keine Datei-Adresse beginnt mit einem Punkt oder steigt mit `..` auf.
- **Markdown in Texten:** in `note`, `state`, `detail`, `then`, `for`, `details`, `next`, `open` und den Texten der
  datierten Zeilen werden `**fett**`, `[Text](https://…)` und nackte Adressen zu Fett und Links (`src/md.ts#mdInline`).
  HTML aus dem Inhalt bleibt Text, ein Link auf ein anderes Schema als http(s), mailto oder `/` bleibt Text.
- **Einzeilig** sind `title`, die Titel der Abschnitte, Karten und Einträge, `question`, Labels, `then`, `yes`, `no`,
  `placeholder`, `status` und `date`: ein Zeilenumbruch oder Tab dort ist eine 400. Diese Texte stehen in seiner
  Nachricht um seine Wahl herum, und ein Umbruch ließe einen Sitz eine Zeile in der Form seiner Antwort schreiben.
- **Grenzen** (`server/seiten.ts#SEITE_GRENZEN`): 64 000 Bytes, 30 Abschnitte, je Liste 20, Titel 120 Zeichen, Frage
  und `then` 500, Texte 4000. Dazu nimmt der eigene Text der Fragen (Seitentitel, je Frage Abschnitt, Frage und längste
  Wahl mit ihrem `then`) in einer Nachricht, die alles beantwortet, höchstens 4000 Zeichen: so passt eine ganz
  beantwortete Seite immer in eine Nachricht (Deckel des Postfachs 10 000). Ein Sitz ohne Postfach-Adresse (der
  Steward) bekommt eine 409: seine Antwort erreichte ihn nie.
- **Kaputter Inhalt macht die Seite nie leer.** Ein unbekanntes Feld, eine verfehlte Form oder kein JSON ist eine 400
  mit **einem Satz**, der das Feld nennt (`{"error": "sections[1].projects[0].state must be a non-empty string",
  "kept": {"rev": 3, …}}`). Die letzte gute Fassung bleibt stehen, und die Seite sagt über dem Inhalt, dass deine
  Änderung nicht genommen wurde und warum. Der nächste gute Schreibvorgang nimmt den Hinweis weg.
- **Fassungen:** derselbe Inhalt noch einmal ist dieselbe Fassung (`existing: true`), anderer Inhalt zählt `rev` hoch.
  `GET /api/self/seite` liest die Seite mit allem, was er schon schickte (`answers`), und den Dateien (`files`);
  `DELETE /api/self/seite` nimmt die Seite weg (die Dateien bleiben). Kein Recht nötig: es ist die eigene Linie.
- **Sein Geschmack an einer Stelle:** Farben und Schriften der Seite und ihrer Blätter stehen in einem Block oben in
  `public/seite.html` (`:root`, dunkel, und gleich darunter hell); die Seite folgt der Einstellung seines Geräts.

### dateien — Dateien der Linie (`PUT /api/self/seite/dateien/<pfad>`)

```bash
# ein Blatt, eine Datei
curl -s -X PUT "$FLEET_SELF_URL/api/self/seite/dateien/werkbank.md" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  --data-binary @werkbank.md
# → {"ok":true,"existing":false,"path":"werkbank.md","bytes":812,"address":"/seite/<linie>/blatt/werkbank.md"}

# ein ganzer Ordner (etwa ein 3D-Viewer: index.html, viewer.js, modell.glb), Datei für Datei
( cd viewer && find . -type f | sed 's|^\./||' | while read -r f; do
    curl -s -X PUT "$FLEET_SELF_URL/api/self/seite/dateien/viewer/$f" -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
      --data-binary @"$f"; echo; done )
```

- `GET /api/self/seite/dateien` listet `{files: [{path, bytes, address}]}`; `DELETE …/dateien/<pfad>` nimmt eine Datei
  oder einen ganzen Ordner weg. Derselbe Pfad noch einmal ersetzt die Datei ganz. Kein Recht nötig.
- **Pfade:** Segmente aus Buchstaben, Ziffern, `.`, `_` und `-`, nie mit einem Punkt vorn (kein `..`, keine versteckte
  Datei), höchstens 8 tief und 300 Zeichen. Ein Ordner wird als seine `index.html` ausgeliefert (`viewer/`).
- **Grenzen** (`server/seiten-dateien.ts#DATEI_GRENZEN`): 64 MB je Datei, 256 MB und 500 Dateien je Linie.
- **Wie er sie öffnet:** Eine Datei steht unter `/seite/<linie>/datei/<pfad>` (ein Blatt in Markdown unter
  `/seite/<linie>/blatt/<pfad>.md`, dort zeichnet die Seite es mit Tabellen). Diese Adresse liegt hinter seinem Login und
  leitet weiter auf `/seite/<linie>/k/<schlüssel>/<pfad>`: der Schlüssel öffnet nur die Dateien dieser Linie, nur zum
  Lesen, höchstens 12 Stunden und nur bis zum nächsten Neustart; ein neuer Klick auf der Seite holt einen neuen. Fleet
  liefert jede Datei **in einer eigenen Sandbox** aus (`Content-Security-Policy: sandbox allow-scripts`, ohne
  `allow-same-origin`): dein HTML und dein Script laufen, aber nicht als das Board und nicht mit seinem Login, laden
  und holen nur aus dem Ordner ihres Schlüssels (`default-src <host>/seite/<linie>/k/<schlüssel>/ data: blob:`, nichts
  von außen, nicht `/api`) und können Fleets Türen nicht für ihn bedienen. Darum braucht ein Viewer alles, was er lädt,
  in seinem eigenen Ordner, mit relativen Adressen (`./viewer.js`, `fetch("./modell.glb")`).
- Fleet liest eine Datei nur aus dem eigenen Ordner der Linie (`<state>/seiten/dateien/<linie>/`): ein Symlink auf dem
  Weg oder als Datei und eine Datei mit einem zweiten Hardlink werden nie ausgeliefert.

**Seine Antwort** schickt er in einem Zug: er beantwortet beliebig viele Fragen und drückt einmal „Send“. Das ist **ein**
Request (`POST /api/seiten/<linie>/antwort {rev, idempotencyKey, answers: [{ask, choice?, text?}]}`) und wird **eine**
Nachricht im Postfach, Absender `{kind: "role", role: "owner"}`, an die Adresse, die die Linie jetzt hält (die erste aus
`messageAddressesFor`: eine Session ihre eigene, die Orchestratorin ihre Rolle). Sie kommt wie jede Post in die Pane
(`From: Owner`) und steht unter `GET /api/self/messages`. Ihr Text (eine `yesno`-Antwort heißt `Yes` oder `No`, und
hinter seiner Wahl steht, was dann geschieht, wie du es schriebst):

```
Answers from your page „Projekte der Werkstatt“ (version 3, 2 of 3 questions):

Wartet auf dich — Dach jetzt bauen?
→ Yes — Die sichtbaren Teile werden heute gebaut.
Bis Freitag bitte.

Wartet auf dich — Welcher Zugang?
Der vom Büro, ab Montag.
```

Seine Worte stehen darin, wie er sie schrieb (nur Leerraum an Anfang und Ende fällt weg); jede Zeile mit `→` davor ist
eines der Labels, die der Sitz anbot. Sein Entwurf bleibt auf seinem Gerät, bis er sendet, auch über ein Neuladen, und
was er schon schickte, steht unter dem Punkt („Sent …“ mit seiner Wahl und seinen Worten). Fleet nimmt die Antwort
**nur aus seinem Browser-Login** (dem Cookie des Boards); ein Self-Token bekommt 403 „an answer on a page is the
owner's — a seat's self token cannot send one“, auch wenn ein Owner-Credential mitreist, ein Bearer 403
`owner-browser-only`. Hat die Seite seit seinem Öffnen eine neue Fassung, ist das eine 409 `page-changed` und nichts
geht raus: die Seite lädt neu, seine Worte bleiben. Sind seine Worte für eine Nachricht zu lang, nennt die 400, wie viele
davon dieser Send tragen kann. Läuft der Sitz der Linie gerade nicht (Ende, Mitte einer Nachfolge), ist das eine 409,
und nichts geht raus. Derselbe `idempotencyKey` noch einmal ist dieselbe Nachricht. Die Hülle `/seite/<linie>` selbst
trägt keinen Inhalt und wird jeder wohlgeformten Adresse gleich ausgeliefert; den Inhalt liest sie aus
`GET /api/seiten/<linie>` hinter dem Owner-Tor.

## memory — `GET /api/self/memory` (seit 2026-09-23, Zeile 42da6bdc)

Das Projektgedächtnis einer Session, gelesen über die EIGENE Self-Tür — in jedem Repo, ohne
`ctl.sh`, ohne Owner-Token. Es speichert nichts: jede Antwort ist aus den Trägern komponiert, die
die Fakten schon besitzen (Task-Zeile samt Hold, Program, `lane-outcomes.jsonl`,
`post-land-audits.jsonl`, die Audit-Queue, der laufende Audit, `context-receipts.jsonl`, git am
HEAD), und jeder Wert nennt seinen Träger als `basis`. Anlass und Zielbild:
`~/local-notes/memory/2026-09-23-memory-system.md` §2/§4 (M1).

**Scope wird abgeleitet, nie erfragt** (`server.ts#memoryScopeFor`):

| Prinzipal | liest | Ablehnung |
|---|---|---|
| Lane | ihren eigenen Task (eine Welle: ihre n Zeilen) und ihr Program-Kopfdatum | `foreign-task`, `foreign-program` (409) |
| gebundene MAIN eines AKTIVEN Programs (`boundProgramForMain`, slot UND openedAt) | alle Zeilen dieses Programs | `foreign-task` (auch für archivierte Zeilen, über `tasks-archive.jsonl`), `foreign-program` (409), unbekannte Zeile 404 `unknown-task` |
| jede andere Session (Steward, ungebundene, recycelter Occupant) | nichts | 409 `no-scope` |

Das gilt für `work`, `sources`, `evidence` und `observations`. `task=<id>` und `program=<id>` VERENGEN nur. Nach dem letzten Await wird der Occupant erneut geprüft:
ein währenddessen recycelter Slot bekommt 409 `occupant-changed`, nie das Slice des Nachfolgers.
Ein Owner-Token ist hier 401 wie überall in der Self-Familie — es gibt keinen Owner-Rückfall.

**`view=work`** (Default) — `{schema:"fleet.memory.work/v1", scope, generatedAt, bootEpoch,
stateRevision, sources:{persisted[], volatile[]}, program, tasks:{rows, total, omitted}, occupants,
coverage, unknown[]}`. Je Zeile: `status`, `kind`, `slot`, **`hold:{grund,at,by,slot}|null`**
(`grund:null` = Hold ohne Grund, sichtbar), `land` (neueste Outcome-Zeile), `audit`, `report`
(neuester Report im Live-Tail), `basis`; nur für eine LANE zusätzlich `comments:[{id,ts,text,from?,verdict?}]`
— die Kommentare der eigenen Zeile ungekürzt, die Tür, die eine im Brief gekürzte Anmerkung nennt
(`server.ts#memoryTaskRow`). Der Auditstatus ist explizit und hat eine feste Rangfolge:
`running`/`starting` (flüchtig, Prozessspeicher) → `queued` (persistierte Queue, nur bei
konfiguriertem Audit) → `terminal` (Ledger, mit `result`, `adjudication`) → `not-configured` →
`unknown` (mit `why`); ohne Land `not-landed`. **Eine fehlende Auditzeile ist nie `running`.**
`queued` trägt auf einer Helfer-Installation (`FLEET_AUDIT_HELPER_GRACE_MS > 0`, seit 2026-10-08 nur
noch Schalter, die Zahl wird nicht gelesen) `hold` (`server.ts#auditHoldOf`): `"quiet"` mit
`releaseAt` — der Takt `server.ts#auditCadenceOf` hält den Lauf nur, solange ein weiteres Land des
Repos reserviert, laufend oder auf der Platte angekündigt ist (`server.ts#auditLandsInFlight`, seit
2026-10-09; ohne eines ist der Eintrag sofort fällig, Ledger `trigger: "no-land"`), und dann, bis das
Repo `FLEET_AUDIT_QUIET_MS`
(Default 20 min) nach seinem jüngsten ungemessenen Land ruhig war, spätestens bis
`FLEET_AUDIT_MAX_WAIT_MS` (Default 60 min) nach dem ältesten; ein Deploy, der auf den Tip wartet,
gibt sofort frei — oder `"waiting for helper"`: freigegeben, und nur ein Helfer fährt ihn. Einen
Mac-Rückfall gibt es nicht, auch nicht nach einem verfallenen Claim; lokal läuft nur, was kein Helfer
nehmen kann (`server.ts#helperClaimBar`), unter denselben zwei Zahlen. Ohne Helfer fehlt `hold`: der
lokale Drain startet auf dem Land. Dieselbe Lesung steht in `GET /api/post-land-audits` → `pending`;
Herleitung: `docs/verify-tiering.md` §6.0b.
`stateRevision` ist ein Hash über die in DIESER Antwort kopierten State-Felder, kein globaler
Zähler; `bootEpoch` ist der Serverstart. Seite: höchstens 50 Zeilen und 32 KiB, was nicht passt,
wird gezählt (`omitted`, `coverage:"truncated"`), nie still verworfen.

**`view=sources`** — heute Deklariertes gegen damals Zugestelltes, nie vermischt:
`declaredNow` wird JETZT aus git am Integrations-HEAD abgeleitet (dieselben drei Planer wie die
Dispatch-Naht bzw. die MAIN-Gründung; `selected[].origin` = `fleet-seed` | `repo-manifest` |
`program`; `nativeRules:{path:"AGENTS.md", trackedAtHead}` — die Repo-Regeln bleiben Originalquelle
und werden nie kopiert). `deliveredThen` sind die Receipts aus `context-receipts.jsonl` (.1 + aktiv).
`readByAgent` ist IMMER `"unknown"`: ein Receipt belegt Bytes in einer Pane, keine Lektüre.
Ausleihen werden separat aus `context-borrows.jsonl` gelesen (`borrowed`, `borrowedAt`, §context);
auch ein Abruf belegt keine Lektüre. Fehlende
Träger stehen benannt in `missing[]` (kein Manifest, kein AGENTS.md, keine Program-Packs, kein
Receipt, fremder Baum); ist die Deklaration nicht ableitbar (z. B. Ziel-Repo ohne AGENTS.md), ist
`declaredNow: null` mit Grund in `unknown[]` und `coverage:"incomplete"` — nie eine leere Liste.

**`view=evidence`** (seit 2026-09-23, Zeile 72dc4f35) — die erhaltenen Reports und Lands EINES
Tasks im Scope (Lane: der eigene; MAIN: `task=<id>` Pflicht, sonst 400 `task-required`), auch aus
dem Archiv. Leser ist der explizite History-Pfad `server/persist.ts#scanGenerationBackward` —
`readLedger` und alle bisherigen Aufrufer bleiben unverändert (zwei Generationen, ganz gelesen), und
nichts davon hängt am Sessions-Poll. Je Träger (`fleet-reports.jsonl`, `lane-outcomes.jsonl`) drei
Generationen — aktiv, `.1`, `.archive` — rückwärts in Append-Reihenfolge (keine globale Zeitsortierung
über Träger hinweg). Deckel je Seite: ≤ 50 Zeilen, ≤ 32 KiB Antwort, ≤ 1 MiB gescannte Bytes je Read
(`page.scannedBytes`); ein Record, der allein zu groß ist, kommt als `textOmitted:{bytes,sourceRef}`.

- **Keine Seite behauptet Abwesenheit.** Bis jeder Träger bis Byte 0 seiner ältesten Generation
  gelesen ist, steht `coverage:"incomplete"` mit `nextCursor` und der Zeile „… NOT a statement of
  absence" in `unknown[]` — auch bei leerem `rows`.
- **Der Cursor** ist serverseitiger Zustand (Prozessspeicher, 30 min, höchstens 128), gebunden an
  Occupant (slot + openedAt), Prinzipal, den einen Task und den beim ersten Read fixierten Cut (je
  Generation Inode + Byte hinter der letzten VOLLSTÄNDIGEN Zeile). Append hinter dem Cut ist erlaubt
  und gehört zum nächsten frischen Read. Eine Generation, deren Inode nicht mehr mit mindestens der
  Cut-Größe auffindbar ist (die Rotation hat `.1` ins Archiv aufgelöst), ergibt 409 `cursor-stale`
  — nie eine Fortsetzung auf anderen Bytes. Ebenso: unbekannter/abgelaufener Cursor, Neustart,
  fremder Occupant/Prinzipal/Task.
- **Eine Entscheidung erscheint nur mit ihrer Open-Zeile.** Die Decision-Zeile nennt nur die
  Report-Id; ihr Subjekt steht erst fest, wenn der Rückwärtsscan die Open-Zeile erreicht. Bis dahin
  wartet sie im Cursor; findet sich die Open-Zeile in keiner Generation, wird sie gezählt
  (`unknown[]`) und nicht gezeigt. **`origin`** wird aus dem Stempel gelesen, nie geraten: Occupant →
  `agent`, `"owner"` → `owner-principal` (ein Credential, kein Beweis menschlichen Urteils), Regel →
  `rule`, alles andere → `unknown`.
- Nicht-JSON-Zeilen werden je Träger gezählt (`carriers[].malformed`, `unknown[]`), nie still
  verworfen. `inLiveTail` sagt je Report, ob der Live-Tail (`FLEET_REPORT_KEEP`) ihn noch hält.

```
curl -s -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) "http://<fleet-host>:<port>/api/self/memory?view=work"
curl -s -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) "http://<fleet-host>:<port>/api/self/memory?view=evidence&task=<id>"
# weiter: …&cursor=<nextCursor>, bis coverage "complete" ist
```

**`view=observations`** (seit 2026-09-24, Zeile 91b039eb) — die State-Snapshot-Samples EINES Tasks
im Scope (wie `view=evidence`: Lane der eigene, MAIN `task=<id>` Pflicht), aus
`state-snapshots.jsonl` (aktiv, `.1`, `.archive`) über denselben Rückwärtsscanner, Cut und dieselben
Deckel wie M2; Cursor ebenso gebunden (Occupant, Prinzipal, Task, Cut). Der Writer
(`server.ts#buildStateSnapshot`) stempelt seit diesem Schnitt je Lane-Element die Join-Schlüssel
`s` (Slot), `openedAt`, `sessionId` (nullable, nie geraten), `projectKey` (opak: 16 hex über den
kanonischen Repo-Pfad — nie der Pfad selbst), `branch`, `taskId`, `programId` und `obs`, je Zeile
`bootEpoch`. Kein Tasktext, keine Pane-Prosa, kein Credential.

- **Zugeordnet wird nach dem Occupant, den die Zeile NENNT**: ein Sample gehört zum Task nur, wenn
  sein Element `taskId` trägt; gruppiert wird nach `(slot, openedAt)` (`occupancies[]`) — zwei
  Belegungen eines Slots verschmelzen nie. Altzeilen ohne diese Schlüssel werden nie per Slotnummer
  zugeordnet, nur gezählt (`unattributed.legacyRows`, `.legacyElementsOnTaskSlots`); nichts wird
  rückgefüllt.
- **`obs` ist die Beobachtungsbasis von `idleS`**: `output` = Pane-Output von diesem Prozess
  gesehen; `boot` = die Idle-Uhr ist der Rehydrierungsstempel dieses Boots und seither kam nichts;
  `none` = nie beobachtet. Bei `boot`/`none` ist `idleS: null` und die Aktivität des Samples
  `unknown` — ein Bootstempel ist keine beobachtete Ruhephase.
- Eine Beobachtung ist Historie ihrer Zeit, kein Live-Gate: nichts autorisiert oder dispatcht daraus.

**Der Startpointer.** Der Program-MAIN-Rail (`server.ts#memoryPointer("main")`, in `RAIL_HEAD`) und
jeder Lane-Gründungs- und Staffelstab-Brief (`memoryPointer("lane")`) tragen einen Absatz
`YOUR MEMORY …` von höchstens 512 UTF-8-Bytes: die Tür und ihre Grenzen, kein kopierter Zustand. Im
Lane-Gründungsbrief steht er HINTER dem Exit-Footer — die Spanne Brief…Footer vermessen die
Dispatch-Proben als Notiz-/Quell-/Anker-Region. Der
Standard-Nachfolgebrief zählt deshalb keine Task-Status mehr (`- Task rows: not copied here …`);
Inbox- und Pflichtenzeilen des Handovers sind unverändert.

Prüfung M3: `e2e/state-snapshot.ts` §f (zwei Belegungen eines Slots gegen die von außen
beobachteten Fenster, Altzeilen, Reboot mit Bootbasis, fremder Task, 0 Geheimnisse im Ledger).

Prüfung: `e2e/self-token.ts#memoryDoor` (eigene Scratch-Instanz, drei Repos × Lane/MAIN, vier
Ablehnungen, Brief ohne Statuskopie; Evidence: 21 entschiedene Reports mit einem aus dem Live-Tail
gefallenen, ein Archivrecord hinter > 1 MiB Nichttreffern, kaputte Zeile, Rotation im Cursorlauf,
unbekannte Herkunft, geborgter Cursor), `e2e/programs.ts` (Rail-Pointer ≤ 512 B, Nachfolgebrief ohne
Zählzeile).

## konzepte — Versionen und Anmerkungen eines Konzepts (seit 2026-09-28, Program 31aa88ea)

Das Konzeptgedaechtnis haelt je Konzept zwei append-only Ledger: `versionen.jsonl` (eine Zeile je
veroeffentlichter Fassung) und `anmerkungen.jsonl` (eine Zeile je Anmerkung oder Statuswechsel). Beide
liegen PRIVAT unter der Wurzel `FLEET_KONZEPT_ROOT` (`<wurzel>/<konzept>/…`), nie in `fleet.json` und nie
im Baum; die Fassung selbst ist `<wurzel>/<konzept>/v<N>.md`, abgelegt von ihrem Schreiber. Code:
`konzept-ledger.ts#konzeptRequest` (ein Handler fuer beide Tueren), Kontext-Ableitung
`server.ts#konzeptKontextFor`, Entwurf `docs/messungen/2026-09-26-s4-entwurf-konzept-versionen-anmerkungen.md`.

**Provenienz ist Server-Sache.** `actor` ist woertlich der `server/auth.ts#Principal` der Anfrage —
`{kind:"session", slot, openedAt, role:"lane"|"main"|"generic"}` an der Self-Tuer, `{kind:"owner", via}` an der
Owner-Tuer. `kontext` ist ein `trace-index.ts#TraceRefs`: `slot` + `openedAt` aus dem Token, `session`
sobald der Server die Konversations-id kennt, dazu die BINDUNG — eine Lane traegt `branch`, `task` und
`program`, eine gebundene MAIN ihr `program`, jede andere Session nichts davon, der Owner `{}` (sein Token beweist keine Bindung). Ein Body,
der `actor` oder `kontext` nennt, ist **400** — nicht still ignoriert. `detailRef` (optional, Form
`TraceDetailRef{source, locator, fp?}`) zeigt auf die Zeile, in der der Anlass stand (Send-Receipt,
Report, Attention-Antwort); ihn nennt der Schreiber.

**Wer:** **jede Session** liest `…/versionen` und `…/anmerkungen` und schreibt eine Anmerkung (seit
2026-10-22, Richtung Schritt 3: „A concept takes annotations from any session“). Bis dahin bekamen
Orchestratorin, freie Sessions und Branch-Sessions (alle Rolle `generic` im Principal) dort **409**. Eine
**Fassung** (`POST …/versionen`) und ein **Verwerfen** bleiben bei der **Lane** und der **gebundenen MAIN
eines aktiven Programs** (`boundProgramForMain`); jede andere Session bekommt dort **409** `a fassung is
published and an anmerkung verworfen by a lane or by the bound MAIN of an active Program — this session is
neither (role <role>); …`. Eine Fassung von `k-owner-korrekturen` nimmt weiter nur der Owner (unten).
Eine Session ohne Bindung schreibt als `role:"generic"` mit `kontext` `{slot, openedAt, session?}` und
gehoert keinem Program: sie erreicht nur Konzepte mit Zugriff `fleet` (`k-claude-fleet`,
`k-owner-korrekturen`, vom Owner als `fleet` erklaerte); ein Konzept eines Programs ist fuer sie **403**
`konzept-program-forbidden: …` (`konzept-ledger.ts#konzeptAccess`). Die Lesetuer
`GET …/k-owner-korrekturen/leseansicht` (unten) liest sie nur in Fleets Repo, mit der Geltung einer Lane. Ohne erkannte
Credential 401 nach 400 ms.
Nach dem Body-Lesen wird der Occupant erneut geprueft; ein recycelter Slot bekommt 409 und nichts wird
geschrieben.

**Status wird gefaltet, nicht doppelt geschrieben.** Eine Anmerkung ist `"offen"`, bis ein spaeteres
Ereignis etwas anderes sagt: eine Version, deren `arbeitetEin` sie nennt (`{eingearbeitet: N}`), oder eine
`verworfen`-Zeile (`{verworfen: grund, actor}`). Das juengste Ereignis gilt; bei gleicher Millisekunde
gewinnt das Verwerfen. Eine Version ist damit EIN Anhaengen, nie ein zweiter Schreibakt in die andere
Datei, den ein Absturz dazwischen zerreissen koennte.

**Serialisiert je Konzept.** Letzte-N-lesen, pruefen und anhaengen laufen in einem Glied einer Kette je
Konzept: gleichzeitige POSTs verlieren keine Zeile und vergeben kein N doppelt (`e2e/konzepte.ts`
§concurrency, Mutationsprobe: ohne Kette bekamen acht POSTs alle N=4).

**Im Brief: ein lesbarer Pfad, nie der Inhalt.** Der Fleet-Seed `konzept-claude-fleet` traegt das Konzept
als privaten Pack (`privateSourceId: k-claude-fleet`, gepinnter `sourceHash`). Jede Gruendung, die ihn waehlt,
loest ihn unter derselben Wurzel auf (`context-plan.ts#resolvePrivatePack`): die hoechste Version aus
`<wurzel>/k-claude-fleet/versionen.jsonl`, ihre Datei `v<N>.md`, gehasht und verglichen. Die Ankerzeile
(`context-plan.ts#renderPrivatePackLines`) nennt `<pfad> | k-claude-fleet v<N> · … · hash match|drift|missing`;
der Pfad steht nur bei einer gelesenen Datei, der Receipt-Eintrag traegt Urteil und Version, nie den Pfad.
Zwei Grenzen: (1) **nur `claude` und `codex`** — jede Pi-Gruendung (`pi`, `pi-zai`, `pi-ox`, `pi-unfenced`)
und `container` lassen ihn als `harness-unsupported` aus, eine gewaehlte Pack-Liste ist dort **409** vor dem
Spawn (Owner-Disposition 804bc34a); (2) **nur Seed-ids** — ein Konzept, das kein Fleet-Seed nennt, wird
nie gelesen (`missing`, `no Fleet seed declares this private source`), und ein privater Pack im
Repo-Manifest ist `manifest-invalid`. Ohne Wurzel, ohne veroeffentlichte Version oder ohne Datei ist das
Urteil `missing` mit Grund und ohne Pfad. Beweis bis zur Dateilesung in der gespawnten Pane:
`e2e/konzepte.ts#privatePackHandover`; die Lese-Regel des Empfaengers `e2e/context-plan.ts#readDelivered`.

**Reihenfolge der Pruefungen** (Teil des Vertrags): Konzept-id (400) → Body (400) → Wurzel (503) → unter
der Sperre der Zustand (404/409). Ein kaputter Body erfaehrt nie, ob ein Speicher existiert.

Ablehnungen, die alle Tueren teilen:

- **400** `konzept id must match ^k-[a-z0-9-]{1,64}$` — die id ist das einzige Pfadsegment unter der Wurzel.
- **400** `actor is set by the server from your credential and its binding — a body cannot name it`
  (ebenso `kontext`, oder beide).
- **400** `this door reads only … — [<feld>] is not read` — jeder Body ist geschlossen.
- **400** `the body must be a JSON object (content-type: application/json)`.
- **503** `FLEET_KONZEPT_ROOT is not set — the konzept store has no root on this server` bzw.
  `FLEET_KONZEPT_ROOT does not name an existing directory — the konzept store is unavailable`. Die
  Wurzel wird je Anfrage geprueft und nie angelegt.
- **404** `not found` fuer einen anderen Pfad oder ein anderes Verb unter `/konzepte/:id/`.

### Versionen — `GET|POST /api/self/konzepte/:id/versionen`

```
curl -s http://<fleet-host>:<port>/api/self/konzepte/<konzept>/versionen \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)

curl -s -X POST http://<fleet-host>:<port>/api/self/konzepte/<konzept>/versionen \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"sha256":"<sha256 von v<N>.md>","anlass":"<warum, ≤500>","geltung":"<wofuer, ≤200>",
       "ebene":"projekt","arbeitetEin":["<anmerkung-id>"],"quellen":{"neu":[]}}'
```

Der Schreiber legt zuerst `<wurzel>/<konzept>/v<N>.md` ab, N = `letzte + 1` aus dem GET (`letzte:null` =
noch keine Version, dann N = 1). Die Route vergibt N selbst, prueft, dass die Datei existiert und auf
`sha256` hasht, und schreibt `{konzept, version:N, vorgaenger:N-1|null, sha256, at, actor, kontext,
anlass, detailRef?, arbeitetEin[], quellen{korpus?, neu[]}, ebene, geltung}`. GET antwortet
`{konzept, versionen[], letzte, malformed}` — eine kaputte oder fremde Zeile zaehlt in `malformed`, nie
still verworfen.

- `ebene` ist eine geschlossene Liste `arbeit|strang|projekt|portfolio|owner`, fehlt sie, gilt
  `projekt` (Owner-Richtung b04fd193, Notiz d7edfbea: EIN Eintragsmodell mit Ebene als Feld; `team` kommt
  spaeter nur ins Modell). Keine Aufstiegslogik — nur das Feld.
- `geltung` ist Pflicht: Freitext 1–200 Zeichen, wofuer der Eintrag gilt.
- `erwartet` ist optional: die Version, die der Schreiber als `letzte` gelesen hat (`null` = noch keine).
  Die Route vergleicht sie unter derselben Konzept-Sperre, die N vergibt; weicht sie ab, **409** und
  nichts wird angehaengt. Fehlt das Feld, gilt das bisherige Verhalten (N = `letzte + 1`, kein Vergleich).

Ablehnungen: **400** `sha256 must be the 64 lowercase hex of v<N>.md` · **400** `anlass must be a string of
1–500 chars` · **400** `geltung must be a string of 1–200 chars` · **400** `ebene must be one of
arbeit|strang|projekt|portfolio|owner (absent = projekt)` · **400** `arbeitetEin must be an array of at most
100 anmerkung ids (16 hex)` · **400** `quellen must be {korpus?: <64 hex>, neu: [...]}` · **400**
`detailRef must be {source, locator, fp?}` · **409** `<konzept>/v<N>.md does not exist — the next version
is <N>; place the file under the root first` · **409** `<konzept>/v<N>.md hashes to <x>, the body names <y>`
· **409** `arbeitetEin names anmerkungen <konzept> does not have: <ids>` · **400** `erwartet must be the
version you read as latest (integer ≥ 1), or null for none yet` · **409** `<konzept> is at version <M>|no
version yet, the body expects version <E>|none yet — re-read and decide again` · **404** (GET) `unknown konzept`.

#### Das Owner-Heft `k-owner-korrekturen` (seit 2026-10-03, Program 31aa88ea)

Entwurf `docs/messungen/2026-10-02-owner-korrekturen-regal-entwurf.md` §Empfehlung, Karte 1 (Schreibseite).
Eine Fassung dieses einen Konzepts nimmt NUR der Owner an (`POST /api/konzepte/k-owner-korrekturen/versionen`);
Lane und gebundene MAIN bekommen auf der Self-Tuer **403** `k-owner-korrekturen takes a fassung only from the
owner (…) — a lane|main proposes through an anmerkung or the clarification chain`, bevor der Body gelesen
wird. Anmerkungen an einer veroeffentlichten Fassung bleiben ihnen und jeder anderen Session offen. `ebene` ist hier `owner` (fehlt
sie, gilt `owner`; jede andere **400**). Alle anderen Konzepte behalten ihre Schreiber unveraendert.

Das Eintragsformat lebt IN der Fassung, nicht im Body: `v<N>.md` traegt genau einen Block
```` ```owner-korrekturen ```` mit JSON `{eintraege: [{id, aussage, quelle, geltung, ersetzt}],
zurueckgezogen?: [{id, grund}]}` — geschlossene Schluessel auf jeder Ebene (`konzept-ledger.ts#parseKorrekturHeft`).
`id` `^[a-z0-9][a-z0-9-]{0,63}$`; `quelle` ein String (≤500) oder ein `detailRef`; `geltung`
`{projekte, rollen, harnesses, modi}`, je Achse `"*"` (bewusst alle) oder eine nicht-leere Namensliste —
eine leere Liste gilt nirgends und wird abgelehnt; `ersetzt` eine Liste aelterer ids (leer, wenn keine).

Jede Fassung ist das GANZE Heft samt Geschichte: ein veroeffentlichter Eintrag steht in jeder spaeteren
Fassung unveraendert, eine Aenderung bekommt eine neue id, die die alte `ersetzt`. Unter der Sperre prueft
die Route (`konzept-ledger.ts#checkKorrekturHeft`), dass die Vorgaenger-Fassung noch auf ihre Ledger-Zeile
hasht, und lehnt mit **409** `k-owner-korrekturen/v<N>.md: …` ab: doppelte id · Selbstabloesung · unbekannte
id in `ersetzt` oder `zurueckgezogen` · zwei Nachfolger fuer dieselbe id · zugleich zurueckgezogen und
ersetzt · Zyklus · andere `geltung` als der ersetzte Eintrag (in diesem Schnitt ersetzt nur identische
Geltung) · ein Eintrag oder Rueckzug der Vorgaenger-Fassung fehlt oder ist veraendert · kein oder mehr als
ein Block. Die Antwort traegt zusaetzlich `eintraege[]`, gefaltet (`#foldKorrekturHeft`): `gilt` ·
`veraltet` mit `abgeloestDurch` · `verworfen` mit `grund` — aus EINER Fassung, nichts wird zweimal
geschrieben.

#### Die Leseansicht — `GET /api/self/konzepte/k-owner-korrekturen/leseansicht` (seit 2026-10-03)

Karte 2 (Leseseite), Entwurf §Dieselbe Lesetuer fuer Claude, Codex und pi-zai. Eine Tuer fuer jeden Harness:

```sh
curl -s http://<fleet-host>:<port>/api/self/konzepte/k-owner-korrekturen/leseansicht \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)
```

**Antwort (200):** `{konzept, version, sha256, geltendeEintraege, ausloeser, volllesen, status, bindung}` aus
der LETZTEN Fassung (`konzept-ledger.ts#konzeptLeseansicht`, gefaltet von `server.ts#korrekturFaltung`). Die
`gilt`-Eintraege, deren `geltung` die Bindung trifft, stehen in genau EINER der beiden Listen, nach `modi`
gefaltet (seit 2026-10-10, Owner 2026-10-09: filtern): keine Bindung
nennt einen Arbeitsmodus, darum faellt nach `modi` nichts weg. `geltendeEintraege` traegt die Eintraege mit
`modi: "*"` VOLL, je `{id, aussage, geltung, ersetzt}` — sie gelten in jeder Arbeit. `ausloeser` traegt jeden
Eintrag mit eigenem Modus als Einzeiler `{id, modi, wann}`; `wann` ist ein Satz aus den Modi und dem
`aussage`-Teil bis zum ersten `; ` oder ` — `, ab zehn Woertern auf acht gekuerzt (`server.ts#korrekturThema`:
`Bei entwurf oder umsetzung: Auf funktionierenden vorhandenen Mechanismen aufbauen und begründbare
Erweiterungen …`). Trifft ein Modus die eigene Arbeit, liest die Session den Eintrag voll ueber den Weg in
`volllesen` (unten). Die private `quelle` wird nie ausgeliefert. `status` ist `{gilt: <Anzahl>, veraltet:
[{id, abgeloestDurch}], verworfen: [{id, grund}]}` ueber die Eintraege derselben Geltung — `gilt` zaehlt beide
Listen; abgeloeste ids bleiben nachvollziehbar, ihr Text nicht. `bindung` `{projekt, rolle, harness}` nennt,
wonach gefiltert wurde. Ein 200 mit zwei leeren Listen heisst NUR: die aktuelle Owner-Fassung hat fuer DIESE
Bindung keinen geltenden Eintrag.

**Volllesen — `GET /api/self/konzepte/k-owner-korrekturen/leseansicht/<id>`** liefert EINEN Eintrag derselben
Sicht voll: `{konzept, version, sha256, eintrag: {id, aussage, geltung, ersetzt}, bindung}`. Es gilt derselbe
Bindungsfilter — eine id, die nicht unter den geltenden Eintraegen DIESER Bindung steht, ist **404** `that id is
no gilt entry of your binding in v<N> — …` ohne Eintragstext; ein Query-Parameter ist auch hier **400**, jedes
andere Verb **404**, jede Abweisung der Leseansicht (unten) gilt unveraendert.

**Die Bindung kommt vom Server, nie aus der Anfrage** (`server.ts#korrekturLeserFor`): `rolle` aus
`positionRole` (`lane` · `program-main` · `orchestrator`), `projekt` der opake projectKey (16 hex ueber den
kanonischen Repo-Pfad) des gebundenen Repositoriums — die Lane ihr Worktree-Repo, sonst das Git-Toplevel des
cwd —, `harness` die Adapter-id des Slots (`claude` bei keiner). Eine Achse trifft, wenn sie `"*"` ist oder
den Wert nennt. Claude-, Codex- und pi-zai-Lanes gleicher Bindung lesen also dieselben Eintraege. Lesen
duerfen Lane, gebundene Program-MAIN und Orchestratorin, dazu seit 2026-10-24 ein Sitz ohne Rolle in Fleets
Repo (ein Bau-Sitz auf einem Board-Branch, ein freier Sitz im Checkout; `server.ts#fleetBaumVon`): er liest
mit `rolle` `lane` und dem Projekt von Fleets Haupt-Checkout, also dieselben Eintraege wie eine Lane dort,
und seine Fassung nennt die Tuer unter „Liest“ als Abschnitt `korrekturen`. Das Heft kennt keine eigene
Bau-Rolle, und seine lane-Eintraege sind die des Bauens. Ein Sitz ohne Rolle in einem fremden Repo bleibt
409: das Heft ist persoenlich und reist nicht. Das erweitert KEIN Schreibrecht — die Fassung
bleibt Owner-Sache (403 oben), die Orchestratorin bleibt an allen anderen Konzept-Pfaden 409.

**Abweisungen, jede benannt und ohne Eintragsliste** — eine unlesbare Sicht erscheint nie als leeres Regal:
**409** `the owner's corrections are read by a lane, a bound Program-MAIN, the Orchestratorin or a seat in
Fleet's repository — this session is none of them: it has no role and works in another repository, and the heft
does not travel there`
(Sitz ohne Rolle in einem fremden Repo) · **409** `this session's working directory is in no git
repository — …` · **400** `the leseansicht takes its scope from your binding, never from the request —
[<params>] is not read` (jeder Query-Parameter) · **401** fuer ein rotiertes Token eines recycelten Slots ·
**409** wenn der Slot waehrend des Lesens den Occupant wechselt · **503** wie oben (Wurzel) · **404**
`k-owner-korrekturen has no directory under the root — no owner fassung exists yet, which is not an empty
heft` · **404** `… has no published fassung yet — that is not an empty heft` · **409** `… v<N> was not
published by the owner (actor <kind>) — there is no current owner fassung to read` (kein Rueckfall auf eine
aeltere Fassung) · **409** `…/v<N>.md is missing — …` · **409** `hash drift: k-owner-korrekturen/v<N>.md
hashes to <x>, its ledger row names <y> — …` · **409** `…/v<N>.md: <Formatfehler>` · **404** `the leseansicht
reads k-owner-korrekturen only — …` fuer jedes andere Konzept · **404** `not found` fuer jedes andere Verb.
Die Owner-Tuer `GET /api/konzepte/k-owner-korrekturen/leseansicht` antwortet **409** `the leseansicht
filters by a session's binding — …`: der Owner hat keine Bindung und liest das ganze Heft ueber `/versionen`
und die Fassungsdateien. Beweis: `e2e/konzepte.ts` §leseansicht, synthetische Eintraege je Geltungsachse,
dazu die Modus-Faltung (voll, Einzeiler, Volllesen) an einer Fassung v5 mit vier Modus-Eintraegen.

**Im Brief statt als Pflicht-GET (Charge 4, `server.ts#ownerKorrekturenText`).** Eine Claude-Lane und eine
Claude-Program-MAIN bekommen diese Sicht beim Start, bei der Nachfolge und beim Harness-Wechsel der Lane schon
gefaltet als Text: jeder Eintrag mit `modi:"*"` woertlich, jeder Modus-Eintrag als Ausloeser-Zeile, dazu die
Leseansicht als Live-Quelle — fuer die Bindung, in die die Session gegruendet wird (`server.ts#korrekturLeserOf`,
dieselben drei Koordinaten wie oben). Die Einzeleintrag-Tuer bleibt der Weg fuer einen Ausloeser. Jede
Abweisung oben laesst den bisherigen Zeiger stehen, dessen Satz sie `unknown` nennt; Codex-, Pi-Sessions und
die Orchestratorin bekommen weiter nur den Zeiger. Gruendungsfenster und Plan-Receipt messen denselben Text
(`owner-heft`). Beweis: `e2e/konzepte.ts` §owner delivery (claude Lane und Program-MAIN, Start und Nachfolge).

### Anmerkungen — `GET|POST /api/self/konzepte/:id/anmerkungen`

```
curl -s -X POST http://<fleet-host>:<port>/api/self/konzepte/<konzept>/anmerkungen \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"version":<N>,"text":"<≤4000>","anker":{"abschnitt":"<≤200>"}}'
```

Eine Anmerkung haengt an genau einer veroeffentlichten Version: `{id, konzept, version, anker?{abschnitt,
satzSha?}, text, at, actor, kontext, detailRef?, status}`; `id` vergibt der Server (16 Hex). GET antwortet
`{konzept, anmerkungen[], malformed}` mit dem gefalteten `status`.

Ablehnungen: **400** `version must be an integer ≥ 1` · **400** `text must be a string of 1–4000 chars` ·
**400** `anker must be {abschnitt, satzSha?}` / `anker.satzSha must be 64 lowercase hex` · **409**
`<konzept> has no version <N> — an anmerkung hangs on a published version (latest: <M|none>)`.

### Verwerfen — `POST /api/self/konzepte/:id/anmerkungen/:aid/verwerfen`

```
curl -s -X POST http://<fleet-host>:<port>/api/self/konzepte/<konzept>/anmerkungen/<aid>/verwerfen \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"grund":"<≤500>"}'
```

Haengt `{art:"verworfen", anmerkung, grund, at, actor, kontext}` an; der Status wird
`{verworfen: grund, actor}` mit dem Principal des Verwerfenden. Ablehnungen: **400** `grund must be a
string of 1–500 chars` · **400** `anmerkung id must match ^[0-9a-f]{16}$` · **404** `<konzept> has no
anmerkung <aid>` · **409** `anmerkung <aid> is already verworfen`.

### Die OWNER-Tuer — `/api/konzepte/:id/versionen` · `/anmerkungen` · `/anmerkungen/:aid/verwerfen`

Dieselben drei Pfade ohne `self/`, hinter dem Token-Gate, mit demselben Handler: `actor` =
`{kind:"owner", via:"bearer"|"cookie"|"query"}`, `kontext` = `{}`. Ohne Owner-Token 401; eine Anfrage,
die ZUSAETZLICH ein Self-Token traegt, loest zu dieser Session auf und bekommt **409** `this is the
owner's konzept door — a session reads and writes through /api/self/konzepte/:id/…`.

```
curl -s -X POST http://<fleet-host>:<port>/api/konzepte/<konzept>/anmerkungen \
  -H "authorization: Bearer $FLEET_TOKEN" -H 'content-type: application/json' \
  -d '{"version":<N>,"text":"<≤4000>"}'
```

### Der OWNER-Index — `GET /api/konzepte` (Karte 2)

Jedes Konzept-Verzeichnis unter der Wurzel, dessen Name `^k-[a-z0-9-]{1,64}$` erfuellt, als
`{konzept, letzte: <Versionszeile>|null, versionen, anmerkungen: {offen, eingearbeitet, verworfen},
malformed}` (`konzept-ledger.ts#konzeptIndex`). Nur Metadaten: die Fassung `v<N>.md` wird dabei nie
gelesen. Dieselben Antworten wie die Owner-Tuer — 401 ohne Owner-Token, **409** fuer eine Anfrage, die
zusaetzlich ein Self-Token traegt, **503** mit
`FLEET_KONZEPT_ROOT` im Text, wenn die Wurzel fehlt. Die Board-Ansicht dazu ist die Queue-Sicht
„Konzepte" (`src/queue.ts#renderKonzeptDetail`); ihr Anmerkungs-Thread ist dieselbe Komponente wie der
Task-Kommentar-Thread (`src/queue.ts#commentThread`).

**Pack-Anschluss (Schnitt 4, f38eb1c8):** ein privater Context Pack, dessen `privateSourceId` eine
Konzept-id ist (Seed `konzept-claude-fleet` → `k-claude-fleet`, Trigger `always`, jede Lane und MAIN
dieses Baums ausser `container`), wird beim Rendern des Anker-Blocks gegen dieselbe Wurzel aufgeloest
(`context-plan.ts#resolvePrivatePack`): Pfad der AKTUELLEN Fassung `<wurzel>/<konzept>/v<N>.md` laut
`versionen.jsonl`, Hash-Urteil `match` (Datei = deklarierter `sourceHash` = Ledger-Zeile) · `drift` (Datei
nach Veroeffentlichung geaendert, oder die aktuelle Fassung ist nicht die deklarierte) · `missing` (keine
Wurzel, keine Version, keine Datei, opake id), dazu die Zeile mit dieser Anmerkungs-Tuer fuer `v<N>`. Der
Inhalt wird nie kopiert; der Receipt traegt `private: {verdict, version}`, nie den Pfad. Beweis:
`e2e/context-plan.ts` (Fixture-Wurzel, je Urteil eine benannte Mutation).

**Grenzen dieses Schnitts:** keine `unknown`-Variante im Principal
(jede Tuer verlangt eine erkannte Credential, D2a 5b71d60c bleibt unberuehrt). Beweis: `e2e/konzepte.ts`
(eigene Scratch-Instanz, `FLEET_E2E_MODULES=konzepte`).

## tasks — `POST /api/self/tasks`, `GET /api/self/program-execution`

Zwei Türen desselben Brackets: die eine LEGT eine Zeile an, die andere SIEHT, wo die Zeilen des
eigenen Programs stehen. Beide sind **nicht-Lane-only** aus demselben Grund wie `release` unten —
eine Lane FÜHRT die Zeile aus, auf die sie gegründet wurde; sie füllt nicht die Queue, aus der ihre
eigene MAIN freigibt. Der `⚙ steward` darf.

`POST /api/self/tasks` (`createTaskForMain`) filed eine Zeile mit `source:"main"`. Ablehnung als
Lane (409, an der Route): `a lane may not file a queue row — a lane executes the row it was founded
on, it does not fill the queue its own MAIN releases from`.

**Optionales `repo`:** Ohne das Feld zielt die pending Zeile weiter auf das Git-Repo des
MAIN-Checkouts. Eine exakt gebundene Program-MAIN darf beim Filen ein anderes Repo benennen, wenn
es bereits in der Liste offener Arbeits-Repos des Dispatch-Ticks steht oder das konfigurierte
`FLEET_DISPATCH_REPO` ist. Die `programId` kommt aus der Bindung; eine MAIN mehrerer Programs WÄHLT
sie mit dem Body-Feld `programId` unter ihren eigenen (§Bindung), `null` ist der Merkzettel.
`base`, `card` und `files.unknownPaths` werden gegen das Ziel-Repo geprüft. Ein leeres, falsch
typisiertes oder unbekanntes `repo` wird als 400 abgewiesen und mintet keine Zeile. Falls das Repo
während der asynchronen Vorbereitung aus der Liste fällt, lautet die Antwort 409 und es wird
ebenfalls nichts gefilt. Das Feld erweitert nur das Filen: Release, Hold, Kartenbestätigung und Land
behalten ihre bestehenden Repo-Grenzen.
Bei einem Filing über die Repo-Grenze trägt die bestehende `main_task`-Audit-Zeile zusätzlich
`slot`, `openedAt`, `mainRepo` und `targetRepo` als eigene Felder. Die beiden Repo-Pfade
sind kanonisch; `openedAt` stammt vom authentifizierten Occupant der Anfrage.

**Optionale Karte (seit 08ec67c0):** der Body darf neben `text`/`kind`/Spawn-Tripel ein
`card{ziel, surface{files, symbols}, done, verify, verboten}` tragen (dieselbe Form nimmt die
Owner-Tür `POST /api/tasks`). Validiert wird mit `card-extract.ts#validateCard` gegen den Repo der
Zeile (`server.ts#authorCardFrom`); jede Lücke — untracked Pfad, nicht auflösbares Symbol, Verify
ohne bekannten Kettenschritt — ist 400 mit dem Befund wörtlich, und nichts wird gefilt. Gespeichert
als `Task.card{model:"author", valid:true}`; Oberfläche, Wellen-Projektion und `register.sh`
(`surface [karte]`) lesen `card.surface.files` vor der Prosa-Ableitung. Ohne `card` unverändert.
Vorlage: `AGENTS.md` §Filing a queue row.
Für eine Klassenkarte lesen beide Türen zusätzlich `card.klasse` und optional `card.rolle`;
unbekannte Klassen oder ungültige Rollen werden als benannte Kartenlücken abgewiesen.

**Optionale Flächen-VORSCHLAG-Liste `files`:** der Body darf zusätzlich eine explizite
`files: ["pfad", …]` tragen. Sie wird AUSSCHLIESSLICH nach `Task.filesProposal` geschrieben — nie
nach `files`, nie nach `filesOrigin`. Das ist dieselbe propose/promote-Grenze wie bei `criterion`
und aus demselben Grund: die MAIN, die die Zeile anlegt, ist die Produzentin, und die
Produzentin bestätigt nicht die Fläche, nach der ihre eigene Arbeit später gebündelt wird.
Bestätigen kann weiterhin nur der Owner an seiner BESTEHENDEN Tür `POST /api/tasks/:id/files` —
mit leerem Body konsumiert sie genau diesen geparkten Vorschlag. Keine neue Route, kein
Auto-Bestätigen, und die Self-Route `POST /api/self/tasks/:id/files-proposal` bleibt unverändert
daneben stehen (sie ist der Weg für eine BESTEHENDE Zeile, dies der für eine neue).

- **Nur DEKLARIERT, nie abgeleitet.** Nichts liest die Prosa der Zeile nach pfadförmigen Tokens;
  abwesendes `files` heißt KEIN VORSCHLAG. Eine automatisch abgeleitete Liste als geparkten
  Vorschlag zu schreiben hieße, eine Vermutung dorthin zu legen, wo der Owner sie mit einem Klick
  zur Tatsache tauft — genau die Fehlhebung, die §files-proposal für den 2026-09-12 misst.
- **`by` kommt vom Server** (`server.ts#filesProposalBy`, dieselbe Herkunftsform wie an der
  Self-Route): eine Lane nach ihrer Branch, jede andere Session nach ihrem Label. `by` im Body ist
  kein gelesenes Feld und fällt am geschlossenen Feld-Set als 400 `[by]`.
- **`unknownPaths` MELDET, es gated nicht** — dieselben drei Zustände wie überall
  (`server.ts#untrackedAmong`): fehlend = getrackter Baum nicht lesbar, `[]` = geprüft und alles
  getrackt, eine Liste = genau diese Pfade trackt der Repo der Zeile nicht. Ein Pfad, den die
  Arbeit erst ANLEGT, ist der normale Fall; die Zeile wird trotzdem gefilt.
- **Ablehnungen, jeweils ohne eine Zeile zu minten:** eine `files`-Angabe, die zu nichts
  normalisiert (kein Array, `[]`, nur Leerstrings) ist 400 `files must be a non-empty list of
  repo-relative paths (at most 20)` — „der Body nannte files" und „der Body nannte keine" bleiben
  zwei verschiedene Anfragen. `files` auf einer ADVISORY Zeile ist 400 `<kind> is advisory — only
  an auftrag row carries a work surface to bundle by`.
- **Ein `release` bestätigt nichts.** `pending → queued` lässt den Vorschlag geparkt und
  `filesOrigin` ungeschrieben.
- **Mit `variants`** parkt der Vorschlag auf der GRUPPEN-Zeile — der Zeile, die diese Tür mintet und
  aus der ihre Varianten gebrieft werden. `variantRowsFor` kopiert keine Fläche, also trägt keine
  Varianten-Zeile einen Vorschlag.
- **Trail:** eine zweite Zeile neben `main_task`, unter dem Event, das das Ledger dafür schon
  reserviert (`task_files_propose`, mit dem vorschlagenden Slot) — Detail
  `<id> N path(s) at filing` plus der untracked-Befund. Zwei Zeilen und nicht eine, aus
  `main_brief`s Grund: eine Zeile anlegen und die Fläche deklarieren, auf der sie steht, sind zwei
  Akte, die ein Leser auseinanderhalten können muss.

**Nach den awaits wird ZWEIMAL nachgewiesen, und es sind zwei verschiedene Fragen.** Der Grund ist
eine Eigenschaft des Speichers, keine Vorsicht: `s` ist das LEBENDE Slot-Objekt, und ein Recycle
mutiert es IN PLACE (`server.ts#ensureSlot` schreibt `openedAt` neu und rotiert `selfToken` auf
derselben Referenz). Alles, was ein Handler nach einem `await` aus `s` liest, ist damit eine Aussage
über den, der den Slot JETZT hält — nicht über die Session, deren Token die Anfrage authentifiziert
hat.

- **Der Occupant, exakt und ZUERST** (`sameSlotStreamOccupant` gegen einen Snapshot aus
  `slotStreamOccupant`): Slot, `openedAt` UND `selfToken`. Der Snapshot wird an der ROUTE genommen,
  **vor `await readJson(req)`** — das ist der erste await des Pfades, ein Snapshot im Handler wäre
  schon zu spät. Recycelter Slot → 409 `slot <n> was recycled while this row was being prepared …
  nothing filed`.
- **Danach die Program-Bindung** (`boundProgramForMain(s, program.id)`, gleiche Program-ID verlangt): der Owner
  kann das Program stilllegen oder die MAIN neu binden, ohne den Slot anzufassen. Verschoben → 409
  `this session's MAIN binding moved from program <alt> to <neu> … nothing filed`.

Die Reihenfolge ist Inhalt: ein Recycle mit anschließender Neubindung DESSELBEN Programs erfüllt die
zweite Prüfung und verletzt die erste, darum läuft die engere zuerst. Zwischen dem letzten Nachweis
und der ersten Mutation liegt kein `await` (Pin). Gemessen wird das Fenster zur LAUFZEIT, nicht als
Quell-Pin: der Server trägt am bewachten Punkt einen Test-Latch (`FLEET_TEST_MAIN_FILE_LATCH`, ohne
die Env-Variable inert), und `e2e/tasks.ts` (f6)/(f7) parkt eine echte Anfrage darin — (f6) ohne
Recycle muss weiter filen, (f7) mit Recycle wird mit dem Satz des Occupants abgelehnt und hinterlässt
weder Zeile noch Vorschlag.

### Der abgeleitete Program-Status (`GET /api/self/program-execution`)

Jede Program-Zeile trägt `status`: eine pro Request berechnete Sicht, die nichts speichert und
nichts bewegt. `main {slot, occupancy, sessionIdMatch}`, `attention {open}` und
`lanes {running, queued, waiting}` stammen aus dem aktuellen Speicherzustand. `lastLand` ist je
Repo des Programs eine Zeile: die neueste gelandete Outcome-Zeile DIESES Repos (`repo`, `land`)
und die Deploy-Zelle dieses Repos — nicht ein neuester Land über alle Repos, der Facts von
mehreren Checkouts auf eine Zeile hängt. `lastAudit` verbindet die `mainAfter` der gelandeten
Zeilen mit dem Audit-Trail und seiner Adjudikation. Wo kein passender Fakt existiert, steht
`null` — nie ein erfundener Erfolg. Die Deploy-Zelle einer Zeile trägt `deploy {codeBehind}`,
wenn der Server genau diesen Checkout vermisst (`REPO_DIR`, also `FLEET_REPO_DIR` oder das
Verzeichnis von `server.ts`); jedes andere Repo nennt in `deployGrund` den Grund („kein
Deploy-Sensor fuer dieses Repo“), statt als blankes `null` unerreichbar zu bleiben, denn
`codeBehind` ist ein Fakt ÜBER diesen Checkout und über keinen anderen. Gelesen wird der
bereits gecachte Wert vom git-Tick; die View startet kein `git`, und solange der Cache leer
ist, ist `codeBehind` `null` (unbekannt), nie `false`.

Die gepollte Owner-Liste `GET /api/programs` öffnet keine Ledger. Sie trägt dieselbe
Speicherhälfte unter `executionStatus`; der Name ist absichtlich verschieden, weil `status` dort
bereits der persistierte Program-Lebenszyklus (`proposed|confirmed|active|complete`) ist.
`lastLand` und `lastAudit` sind in dieser Liste weggelassen. Der Owner-Poll
`GET /api/sessions` trägt `programsStale` nur, wenn mindestens ein aktives Program eine stale
MAIN-Bindung hat; bei null ist das Feld wegen des Poll-Budgets abwesend.

Jede Program-Zeile trägt außerdem `clarifications`: nur Rückfragen dieses Programs mit
`status:"send-uncertain"`, deren Worker-Occupant noch exakt lebt. Die Zeile nennt `id`,
`workerSlot`, `ageMs` (seit `askedAt`) und `nextAction` mit dem einzigen erlaubten Retrypfad:
`retry identical text -> POST /api/self/clarifications/<id>/reply`. Der Text muss byte-identisch
zur gespeicherten Antwort sein. Ein erfolgreicher Retry entfernt die Zeile aus dieser Projektion;
ein Tick sendet sie niemals erneut.

### Landbereit-Liste und einmaliges Wecken (`GET /api/self/program-execution`)

Je Program führt `landbereit = {rows, nudgeAfterMs}` die angenommenen `complete`-Reports
laufender Aufträge, deren aktuelle Lane done-looking ist und für die noch kein Land-Lauf
begonnen hat. `rows` sortiert älteste Report-Eingänge zuerst, bei Gleichstand nach Task-ID.
Jede Zeile enthält `taskId`, `reportId`, `slot`, `openedAt`, `branch`, `reportedAt`,
`acceptedAt`, `ageMs` (Serverzeit minus Report-Eingang) und `nudgeEventId` (anfangs `null`).
Der Report muss der aktuelle sein und exakt Task, Program, Lane-Belegung, Branch und
Arbeitsverzeichnis zuordnen. Unbeurteilte, abgelehnte oder überholte Reports, unbekannte
Lane-Fakten und bereits begonnene Lands stehen nicht in der Liste. Sie erteilt keine Land-Rechte.

Der vorhandene Watch-Tick erzeugt für jede Zeile **ein** bestehendes `lane-ready`-Event,
sobald `ageMs > FLEET_LAND_READY_NUDGE_MS` (Default **900000 ms / 15 Minuten**).
Empfänger ist die aktuell exakt gebundene, lebende Program-MAIN, Adresse `{kind:"program",id}`.
Der Volltext verweist auf die Liste und die ausstehende Entscheidung. Zustellung und ACK laufen
über die bestehenden Event-Türen; kein neuer Tick, Zustellweg oder Auto-Land entsteht.
Der Report speichert `landReadyNudgeEventId` zusammen mit dem Event vor jeder Zustellung.
Damit erzeugen ACK, Event-Retention und Server-Neustart keinen zweiten Weck-Event für diesen Report.
`landCalledAt` wird beim Beginn eines Merge-/Confirm-/Land-Laufs für die aktuelle Lane gespeichert.
Ein noch ausstehender Nudge wird dann `subject-gone`: seine Land-Pflicht besteht nicht mehr.
Die Event-Zustellung prüft diese Pflicht auch nach ihren externen Awaits. Ein bereits zugestelltes
Event bleibt als Zustellbeleg erhalten. Nach dem Land entsteht kein neuer Nudge.

**Vorhermessung reproduzieren.** Die folgende Rechnung nimmt ausschließlich einen eingefrorenen
Auszug mit `MANIFEST.json` (`frozenAt`, `files{name:{bytes,sha256}}`), `audit.jsonl` und
`lane-outcomes.jsonl`. Das Fenster endet bei `frozenAt` und beginnt 14 Tage davor. Cohort sind
abgeschlossene Lands in diesem Fenster, deren letzter Complete-Report ebenfalls im Fenster liegt;
Start ist der erste beobachtete `self_land_start` nach diesem Report. Ein dazwischenliegendes
`needs-main`/`failed` schließt das Intervall aus. Lane-Slots werden durch beobachtete
`slot_open`/`slot_kill` begrenzt; fehlende Identität bleibt unknown. Program-ID stammt explizit
aus dem Land-Aufruf, MAIN-Slot aus dessen Audit-Zeile. Aggregiert wird je Program-MAIN über
Nachfolgen desselben Programs; Slotnummern sind diagnostisch, kein Beweis gleicher Sessions.
Median mittelt die beiden zentralen Werte; p90 ist nearest-rank (`ceil(0.9*n)`).
Das misst Eingang bis Aufruf einschließlich Prüfung und Entscheidungen, keine bewiesene Leerlaufzeit.
Offene Lanes und nicht zuordenbare Lands werden nicht zu Nullintervallen.

```sh
python3 - ~/fleet-extracts/2026-10-04-a2 <<'PY'
import json, re, hashlib, math, statistics
from pathlib import Path
import sys
from collections import defaultdict, Counter
from datetime import datetime, timezone
root=Path(sys.argv[1])
manifest=json.loads((root/'MANIFEST.json').read_text()); end=manifest['frozenAt']; begin=end-14*86400000
for name,expected in manifest['files'].items():
 data=(root/name).read_bytes()
 assert len(data)==expected['bytes'] and hashlib.sha256(data).hexdigest()==expected['sha256'], name
rows=[dict(json.loads(raw),line=i) for i,raw in enumerate((root/'audit.jsonl').open(),1)]
rows.sort(key=lambda r:(r['ts'],r['line']))
occupants={}; reports=defaultdict(list); starts=defaultdict(list); exclusions=Counter()
for r in rows:
 event=r['event']; detail=r.get('detail',''); slot=r.get('slot')
 if event=='slot_open':
  match=re.search(r'/fleet-([^ /]+)(?:\s|$)',detail)
  occupants[slot]=(match and 'fleet/'+match[1],r['ts'])
 elif event=='slot_kill': occupants.pop(slot,None)
 elif event=='fleet_report_open':
  occ=occupants.get(slot); status=re.search(r'\bstatus=([^ ]+)',detail)
  if occ and occ[0] and status: reports[occ].append((r,status[1]))
 elif event=='self_land_start':
  lane=re.search(r'\blane=(\d+)',detail); program=re.search(r'\bprogram=([0-9a-f]+)',detail)
  occ=occupants.get(int(lane[1])) if lane else None
  if occ and occ[0] and program: starts[occ].append((r,program[1]))
  else: exclusions['land_identity_unknown']+=1
outcomes=defaultdict(list)
for raw in (root/'lane-outcomes.jsonl').open():
 r=json.loads(raw)
 if r.get('disposition')=='landed' and begin<=r.get('landAt',r.get('ts',0))<=end: outcomes[r['branch']].append(r)
samples=[]
for branch, outs in outcomes.items():
 if len(outs)!=1: exclusions['duplicate_branch']+=1; continue
 out=outs[0]; at=out.get('landAt') or out['ts']
 pairs=[]
 for occ, calls in starts.items():
  if occ[0]!=branch: continue
  for report,status in reports[occ]:
   following=[(r,p) for r,p in calls if report['ts']<=r['ts']<=at]
   if status=='complete' and following: pairs.append((report,following[0],occ))
 if not pairs: exclusions['complete_or_land_unknown']+=1; continue
 report,(call,program),occ=max(pairs,key=lambda pair:pair[0]['ts'])
 if not begin<=report['ts']<=end: exclusions['report_outside_window']+=1; continue
 if any(status in ('needs-main','failed') and report['ts']<r['ts']<call['ts'] for r,status in reports[occ]):
  exclusions['superseded_complete']+=1; continue
 samples.append(dict(program=program,mainSlot=call['slot'],branch=branch,reportLine=report['line'],landLine=call['line'],ms=call['ts']-report['ts']))
groups=defaultdict(list)
for s in samples: groups[s['program']].append(s['ms']/60000)
print('manifest_sha256',hashlib.sha256((root/'MANIFEST.json').read_bytes()).hexdigest())
print('window',*[datetime.fromtimestamp(t/1000,timezone.utc).isoformat() for t in (begin,end)])
for program,values in sorted(groups.items()):
 values.sort(); print(program,'slots',sorted({s['mainSlot'] for s in samples if s['program']==program}),'n',len(values),'median_min',round(statistics.median(values),3),'p90_min',round(values[math.ceil(.9*len(values))-1],3))
print('total',len(samples),'sum_min',round(sum(s['ms'] for s in samples)/60000,3),'unknown',dict(exclusions))

PY
```

### Der Übergabe-Record `handover` (`GET /api/self/program-execution`)

Jede Program-Zeile trägt `handover`: `null`, solange keine Standard-Nachfolge stattfand, sonst
`{at, from, to, obligations, settled, lost, dropped}` — der persistierte Record
(`server.ts#captureProgramHandover`, Form `server/types.ts#ProgramHandover`). Er armiert nichts neu
und löscht nichts; Neu-Registrieren bleibt der eigene Akt der Nachfolgerin über die normalen Türen.

- **`obligations` = die OFFENEN Pflichten**, je Zeile `{kind, id, at, text, detail}` mit `detail.owedBy`
  (welche Session sie schuldete). Frisch erfasst werden die bewaffneten Watches und die Autos der
  scheidenden Session; aus dem vorigen Record weitergetragen wird eine Zeile nur, solange sie OFFEN
  ist. `PROGRAM_HANDOVER_MAX` (45) bleibt die Verweigerungsgrenze: mehr offene Zeilen verweigern die
  Nachfolge, statt eine zu verlieren.
- **`settled` = die in einer Nachfolge als erledigt GEMESSENEN Zeilen**, dieselbe Zeilenform plus
  `settled{at, how}`, älteste zuerst, Deckel ebenfalls 45 — darüber fällt die älteste. `how` nennt
  den Test, kein Urteil über die Arbeit: `watch-row-gone` (keine Zeile mit dieser id mehr in
  `watches[]`), `audit-recorded` (bei `detail.kind: "audit"` zusätzlich: eine
  `post-land-audits`-Zeile deckt ihr `mainAfter`, gelesen über die zwei neuesten Ledger-Generationen),
  `auto-row-gone` (keine Auto-Zeile dieser id mehr). Eine Audit-Watch ohne deckende Audit-Zeile
  bleibt offen, auch wenn ihre Watch-Zeile weg ist. Historische `attention`-Zeilen haben keinen
  solchen Test und werden weiter getragen.
- **`lost` = nicht übertragbare Zeilen** mit `id`, `kind` (`clarification` oder `fleet-event`) und `reason` (etwa `lane gone`, `program not active`, `no successor bound`). Die Program-Sicht zeigt die Liste unverändert; `dropped` behält seine bisherige Bedeutung.
- Alte Records ohne `settled` oder `lost` laden mit leeren Listen.

### Der Stand einer Lane (`GET /api/self/program-execution` → `lanes.rows`)

Owner 2026-10-07: Die MAIN soll ohne Umweg sehen, was auf dieser Lane
fehlt, in einfacher Form. Die Lane schreibt ihren Stand mit
`POST /api/self/handover {"intent": "…"}` (§handover oben); der neue ersetzt den alten, er überlebt
einen Server-Neustart für dieselbe Belegung und erzeugt keinen fleet-report, keinen Inbox-Eintrag und
keine Entscheidung. Die MAIN liest ihn neben den Git-Fakten in jeder Zeile von `lanes.rows`:

| Feld | Quelle | `null` heißt |
|---|---|---|
| `ahead`, `dirty` | `tickGit`-Cache (`gitInfo`): Commits vor der Basis, Zahl geänderter Pfade | der Takt hat diese Belegung noch nicht vermessen |
| `idleMs` | `now - lastOutput` | keine Pane-Ausgabe beobachtet |
| `files` | `server.ts#laneHunkInfo`: berührte Dateien seit dem Fork, sortiert | nicht gelesen (keine gesendete Zeile, kein Anker, Diff fehlgeschlagen) |
| `ctx` | `contextFill`: Füllstand in Prozent | Harness/Transkript nicht messbar |
| `cacheWarm` | `deliveryCacheState`: Prompt-Cache vor seiner Kante | keine Cache-Lesung |
| `stand` | `{at, intent, ahead}` der aktuellen Belegung; `ahead` = Stand von `ahead` beim Schreiben (frisch gelesen) | kein Stand geschrieben (`ahead: null`: Basis nicht lesbar) |

Fehlende Werte sind `null`, nie `0`. `band` trägt den Board-Namen der Lane (`10B` = Band 10, Buchstabe B),
gelesen über `server.ts#laneNameOf` aus dem persistierten Buchstaben — dieselbe Zeichenkette, die ihre
Lane-Ereignisse als `subjectName` tragen; `null` heißt: Lane vor dem Buchstabenfeld, kein Name. Die View macht keinen Git-Aufruf: Git-Fakten gelten nur, solange
`tickGit` sie für genau diese Belegung beglaubigt hat (`operationalGitOccupants`), sonst `null`.

**Die Stand-Erinnerung** (Zeile b366597f, `server.ts#tickLaneStand`, Regeln
`lane-signals.ts#laneStandNudge`): ein Server-Takt tippt einer Program-Lane EINE Zeile
(`path=stand-nudge`, „… schreib deiner MAIN den Stand: POST /api/self/handover …"), sobald sie seit
ihrem letzten Stand Fortschritt hat. Genau zwei Auslöser, beide aus `.env`:

- `FLEET_LANE_STAND_COMMITS` (Default 3) — `ahead` ist seit dem letzten Stand um mindestens so viel
  gewachsen (ohne Stand zählt es ab 0);
- `FLEET_LANE_STAND_IDLE_MS` (Default 20 min) — die Lane ruht so lange und `ahead` ist seit dem
  letzten Stand überhaupt gewachsen. Ein reiner Idle-Auslöser ist das nie.

Jeder Auslöser feuert je Stand höchstens einmal (persistiert in `Slot.laneStandNudged`, ein Neustart
erinnert nicht doppelt); erst ein neuer Stand setzt das zurück. Nie bei `awaiting`, nie in eine
arbeitende Pane (`canDeliver`, Ruheschwelle `MERGE_IDLE_MS` bzw. die Idle-Schwelle), nie in eine
MAIN-Pane, und nicht, wenn nach dem letzten Commit schon ein Stand oder ein terminaler Report
(`complete`/`failed`/`needs-main`) dieser Belegung steht — done-looking allein sperrt nicht. `0`
schaltet einen Auslöser ab; beide `0`: kein Timer. Die Suite fährt ihn aus (`e2e-isolated.sh`) und
misst ihn in `e2e/programs.ts` scharf geschaltet. Defaults: Messnotiz
`docs/messungen/2026-10-07-live-worktree-konzept.md` §8.

### Die abgeleitete `phase` (`GET /api/self/program-execution`)

Jede Zeile in `tasks.rows[]` trägt seit Slice A vier zusätzliche Felder. **Sie werden pro Request
GERECHNET und nirgends gespeichert** — kein persistiertes Feld, keine Migration, kein Backfill;
Rollback ist das Löschen der Rechnung. Die Quelle ist `program-phase.ts` (`phaseOf`), eine reine
Funktion über eine geschlossene Eingabeliste.

| Feld | Typ | Bedeutung |
|---|---|---|
| `phase` | `READY · RUNNING · REVIEWABLE · REVIEW_PARKED · INTEGRATING · OWNER_GATE · CONTINUE · UNKNOWN` | wo die Zeile auf der Schiene sitzt |
| `phaseBasis` | `string[]` | die Regel, die entschied (`R0`…`R13`, einschliesslich `R6p`), plus bei `RUNNING` die nicht erfüllten Klauseln des Lane-Prädikats im Wortlaut von `lane-signals.ts` |
| `note` | `string \| null` | `task.note` wörtlich, **nur** wenn sie mit `waiting:` beginnt (der Satz, den der Dispatch-Tick selbst geschrieben hat) — sonst `null` |
| `candidate` | `{sha, basis: "merge-last" \| "lane-outcome" \| "none"}` | eine bereits persistierte Kandidaten-Sha, nie eine erzeugte |

**`phase` bewertet NICHTS.** Sie sagt, wo eine Zeile steht, nie ob die Arbeit gut ist. Die
semantische Hälfte bleibt, wo sie ist: der Freitext-Report mit seinem dreiwertigen Outcome, die
unabhängige Kritiker-Evidenz (lane-outcomes, der ②-Reviewer-Kontrakt, der Post-Land-Audit) und der
Owner. Und sie AKTUIERT nichts: die persistierten Übergänge schreiben weiterhin ausschließlich der
Dispatch-Tick (`queued→sent`), `landLane` (`sent→done`), der Watch-Tick (Prädikat→Event) und der
Owner (Merge-Route, Attention-Antwort).

**`REVIEW_PARKED` ist ein mechanischer Ort, kein Urteil.** R6p steht unmittelbar vor R6 und greift
nur fuer eine `sent`-Zeile ohne lebende Lane, die ein persistierter Review-Candidate ihres Programs
benennt. `phaseBasis` nennt Candidate-ID und `expiresAt`; fehlt dieser Candidate, bleibt dieselbe
Form R6/`UNKNOWN`.

**`UNKNOWN` ist ein WERT, kein Default-Zweig.** Es ist die Antwort, wenn eine benötigte Eingabe
fehlt, `null` oder widersprüchlich ist — eine `sent`-Zeile ohne lebende Lane und ohne Review-Candidate (R6, Boot-Recovery),
eine Lane, deren Pane nie beobachtet wurde oder deren git-Fakten der Tick noch nicht geholt hat
(R10), eine terminale Zeile ohne `landed`-Outcome (R2). Jede solche Zeile legt zusätzlich **einen
nummerierten Satz** in das bestehende `unknown[]` der View, der die fehlende Eingabe benennt.

**Was die Reduktion NICHT liest** (und ein Pin in `e2e/pins.ts` hält es fest): `fleetReports`
(auf 20 terminale Zeilen gekappt), Pane-Text, Transcript-Bytes, `Task.brief`/`comments`,
irgendeine `lastResult`-Prosa, terminale Attention-Zeilen (ebenfalls gekappt) — und sie spawnt kein
`git`. Eine gekappte oder lebende Text-Eingabe würde dieselbe Zeile zwischen zwei GETs ohne
Faktenänderung anders projizieren; genau das ist der Falsifikator.

**Eine bekannte Lücke wird BENANNT, nicht erfunden.** Eine Lane, die dreckig mit `ahead=0` stehen
bleibt, kann `done-looking` strukturell nicht erfüllen und bleibt `RUNNING`. Die Projektion hängt
dann `idle ≥ threshold, dirty>0, ahead=0 — not reviewable by predicate` an `phaseBasis` — als
Basis-Zeile, nicht als Phase: ein `STALLED` zu erfinden wäre eine Qualitätsaussage.



### Die Program-Retention haelt fest, was eine offene Zeile nennt (K2)

`MAX_PROGRAMS = 100` ist eine harte Konstante ohne Env-Tuer. Ueber dem Budget kuerzt
`server.ts#capPrograms` **nur COMPLETE** Programs — ein `proposed`/`confirmed`/`active` Program
wurde nie verdraengt. **Seit K2 kuerzt sie ausserdem nur UNREFERENZIERTE COMPLETE Programs:** ein
Task in `pending`, `queued` oder `sent`, dessen `programId` das Program nennt, haelt es fest. Der
Grund ist die Aufloesung, nicht die Hoeflichkeit — `programId` ist die Klammer, durch die Dispatch
(`programDispatchOn`), die `phase`-Ableitung und jede Zeile dieser Ausfuehrungssicht das Program
finden; ein verdraengtes Program liesse genau die Zeilen, die der Owner noch in der Queue sieht,
auf nichts zeigen.

Vier Saetze, die man dabei braucht:

- **Terminal haelt nicht.** `done` und `archived` nennen nichts mehr; eine Statusaenderung gibt das
  Program frei — aber **erst beim naechsten Retentionslauf**, denn nichts laesst die Kappung wegen
  eines geschlossenen Tasks neu laufen. Der Ueberhang ist kein Rueckstand, sondern ein Fakt ueber
  die Queue zum Zeitpunkt der letzten Kappung.
- **Die Liste darf ueber dem Budget stehen.** Sind alle kuerzbaren Zeilen genannt, bleiben sie alle
  — sichtbar als Referenzbedarf. Die Alternative waere der Verlust, gegen den der Deckel hier
  ueberhaupt aufgeweicht wurde. Live-Zeilen konnten das Budget schon vorher ueberschreiten.
- **Eine Referenz erfindet nichts.** Ein `programId`, zu dem keine Zeile in der Datei steht, holt
  kein Program zurueck; und eine Task-Zeile, die der Loader verwirft (malformed), haelt nichts,
  weil sie nicht existiert.
- **Die Kappung LIEST die Queue und schreibt sie nie.** Kein Task wird veraendert, umgehaengt oder
  bereinigt — ein baumelnder Zeiger wird festgehalten, nicht repariert.

Die Reihenfolge ist Teil des Vertrags: `loadState` liest die Task-Liste zurueck (`capTasks`),
**bevor** es `capPrograms(loaded, tasks)` ruft. Liefe es andersherum, fragte die Referenzpruefung
beim Boot eine leere Queue und verdraengte genau die Klammern, fuer die sie da ist. Darum ist die
Task-Liste ein **Parameter** von `capPrograms` und kein gelesenes Modul-Global: jede Aufrufstelle
muss den Stand benennen, gegen den sie entscheidet. Beweis: `e2e/programs.ts` (gepflanzter Zustand,
beide Eingaenge, sieben Gegenproben) und zwei Pins in `e2e/pins.ts` fuer Form und Reihenfolge.

**Andere Halter sind damit NICHT versorgt**, und dieser Schnitt gibt sich nicht als vollstaendiger
Retentionsvertrag aus: eine offene `AttentionRequest` traegt ein PFLICHT-`programId`, eine offene
Clarification, ein `FleetReport`, eine Lane und eine Outcome-Zeile tragen es als Provenienz. Keiner
dieser Halter haelt heute ein Program fest.

## release — `POST /api/self/tasks/:id/release`

**Die Route DISPATCHT NICHT.** Sie schreibt genau einen Übergang, `pending → queued`, und nichts
sonst; gestartet wird die Zeile weiterhin vom Tick. Jedes Gate, das entscheidet, ob eine
freigegebene Zeile wirklich LAUFEN darf, bleibt damit unberührt und beim Tick — Master-Stop und
Quiet Hours (`canDeliver`), der Repo-Deckel `DISPATCH_MAX_LANES`, der Program-Deckel
`DISPATCH_MAX_LANES_PER_PROGRAM`, das Analyse-Gate und der Kollisions-Read. Die Route weitet WER
freigeben darf. Sie weitet nichts daran, was unbeaufsichtigt laufen darf.

```
curl -X POST http://<fleet-host>:<port>/api/self/tasks/<taskId>/release \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)
```

**Sie nimmt KEINEN Body**, und das ist eine Eigenschaft, keine Sparsamkeit: `programId` und `repo`
sind genau die zwei Felder, mit denen ein Request Arbeit außerhalb der eigenen Authority
nominieren könnte — das Program kommt aus der MAIN-Bindung (`boundProgramForMain`), das Repo aus
dem Checkout des Aufrufers (`repoKeyOf`). `/api/self/autos` ignoriert ein `slot`-Feld aus demselben
Grund; hier gibt es gar nichts erst zu ignorieren (in `e2e/pins.ts` gepinnt).

Antwort bei Erfolg: `{ok:true, sessionIdMatch, task:{id,kind,status,releasedBy,programId}}`.
`sessionIdMatch` (`exact` | `divergent` | `unknown`) wird BERICHTET, nie gegated — dieselbe Form
wie bei `/api/self/attention` und `/api/self/succeed`. `releasedBy` steht danach auf `"machine"`
(gesetzt über den Helfer `releaseTask`, nie per nackter Zuweisung), und der Trail trägt zusätzlich
ein `task_release`-Audit-Event, weil ein späterer beaufsichtigter ▸ start das Feld überschreibt.

- Deckel: **`PROGRAM_MAX_RELEASED` freigegebene, noch nicht gestartete Zeilen pro Program**
  (`FLEET_PROGRAM_MAX_RELEASED`, Default 5). Gezählt werden ausschließlich `queued`-Zeilen des
  Programs ohne Hold; eine gehaltene `queued`-Zeile belegt bis zum Aufheben des Holds keinen Platz.
  `sent`-Zeilen sind Lanes und bereits doppelt durch die zwei Dispatch-Deckel gebunden.
  Der Deckel bindet QUEUE-TIEFE und sonst nichts — und **nur unter der Freigabe-Politik `manual`**
  (Abschnitt unten): unter `card-valid`/`all` ist die freigegebene Menge die Queue des Programs selbst.
- **Auf einer GEHALTENEN `queued`-Zeile** hebt die Route den Hold auf und schreibt sonst nichts:
  `{ok:true, sessionIdMatch, lifted:"hold", task:{…}}`, ein `task_hold`-Audit-Event
  (`… lifted grund=<der aufgehobene Grund, JSON, oder null>`). Auf einer gehaltenen `pending`-Zeile
  ist es die normale Freigabe — `releaseTask` hebt jeden Hold mit auf, und das `task_release`-Event
  endet dann auf ` hold-lifted grund=…`. Unter `manual` misst auch das Aufheben eines `queued`-Holds
  den Deckel: bei vollem Deckel 409, der Hold bleibt gesetzt und die Fehlermeldung zählt nur
  nicht gehaltene Zeilen.
- **Nur mit gültiger Karte (seit 2026-09-18, Zeile 4ae22c7a, `server.ts#releaseCardRefusal`).** Der
  Startplan liest die Reihenfolge einer Zeile AUSSCHLIESSLICH aus `card.after`; K3 (1da3b56c) wurde
  ohne Karte freigegeben und startete 13 min nach dem Filen, sein `NACH a8bbd1af` stand nur in der
  Prosa. Die Tür gibt deshalb nur eine Zeile frei, deren Karte (1) existiert, (2) gültig ist (keine
  Lücke außer `rolle.*`), (3) nicht älter ist als der Brief, und (4) jede Queue-Zeile in `after`
  trägt, die Text oder Brief als Reihenfolge nennen — eine `NACH:`-Kopfzeile ganz, inline
  `nach|after|wartet auf <8-hex>` (`waits.ts#namedAfterIds`; eine Sha in der Prosa, die keine
  Queue-Zeile ist, zählt nicht). Sonst 409 `a release needs a valid card — <welcher der vier>`.
  **Welcher Text die Reihenfolge nennt, entscheidet die Urheberschaft des Briefs**
  (`start-plan.ts#orderTextOf`, dieselbe Lesung an beiden Release-Türen und in beiden
  Startplan-Buildern, Route und `bun start-plan.ts --state`): ein von Hand geschriebener Brief mit
  `edited === true` und `by` genau `"main"` oder `"owner"` ist der aktuelle Auftrag und ERSETZT die
  Reihenfolge des Originaltexts — ein `NACH`, das der Autor gestrichen hat, hält die Zeile nicht mehr
  (Zeile 15d3c2a5: `afterMissing` nannte den alten Vorgänger unter einer frisch vom Brief gelesenen
  Karte). Jede andere Form liest Text UND Brief: ein kompilierter Brief (`edited` nicht `true`) darf
  kein Original-`NACH` verlieren, ein gepinnter Brief ohne `by` (vor 2026-09-11) bekommt keine
  Autorschaft zugeschrieben, und ein fehlerhafter oder widersprüchlicher Stempel (`edited` kein
  Boolean `true`, unbekanntes `by`, `by` ohne `edited`) zählt als kein Autor. Ein Inline-`NACH` des
  wirksamen Briefs bleibt eine Reihenfolge, eine veraltete oder ungültige Karte bleibt ein 409, und
  eine Variante liest Brief und Karte ihrer Gruppe.
  Die Autoren-Karte (`card{…}` beim Filen) kennt kein `after`; eine Zeile mit Reihenfolge wird mit
  der `NACH:`-Kopfzeile des Filing-Formats gefilet, die der Karten-Sweep ohne Modell liest. Geprüft
  NACH Harness-Gate und VOR dem Deckel; ein gehaltenes `queued` wird ohne Kartenprüfung entsperrt
  (es ist schon freigegeben).
- Ablehnungen — jede sagt in ihren eigenen Worten, was der Aufrufer zu reparieren hat:
  - **als LANE 409** (an der Route, vor dem Handler):
    `a lane may not release a queue row — releasing is the bracket above lanes`. Eine Lane FÜHRT
    die Zeile aus, auf die sie gegründet wurde; sie füllt nicht die Queue, aus der ihre eigene MAIN
    freigibt. Der `⚙ steward` darf.
  - **keine Program-Bindung** (409): `not the current bound MAIN of an active program …`.
  - **unbekannte Zeile** (404): `unknown task`.
  - **fremdes Program** (409): `task belongs to no program of this MAIN — a Program-MAIN releases
    only rows of program <id>` (bei mehreren: `programs <ids>`). Das Program kommt aus der ZEILE
    und muss eines der gebundenen sein (§Bindung). Eine Zeile ohne Program (`programId` null) ist niemandes; für sie
    bleibt der `▸ queue`-Knopf des Owners die einzige Tür.
  - **`kind != auftrag`** (409): `a <kind> is advisory — the dispatcher never runs this` —
    wortgleich mit den zwei bestehenden Türen.
  - **Status != `pending`** (409): `task is <status> — only a pending row can be released`. Nur
    `pending → queued` ist eine Freigabe; `queued` ist schon frei, `sent` läuft, terminal ist
    Historie. **Ein wiederholter Aufruf ist damit NICHT idempotent** — er antwortet 409 mit dem
    Status, den er vorgefunden hat.
  - **kein git-Repo** (409): `this session's checkout is not a git repository — the release target
    repo cannot be derived`. Ein nicht ableitbares Repo scheitert als ES SELBST, statt still als
    „passt" durchzugehen.
  - **kein Dispatch-Repo** (409): `no dispatch repo is configured — a released row would have
    nowhere to run` (die Zeile trägt kein `repo` und `FLEET_DISPATCH_REPO` ist leer).
  - **Repo-Grenze** (409): `task targets <x> and this MAIN is bound in <y> — a release never
    reaches across repositories`. Eine freigegebene Zeile spawnt eine unbeaufsichtigte Lane im
    Ziel-Repo und isst dessen `DISPATCH_MAX_LANES`-Budget.
  - **nicht automatisierbare Harness** (409): `harness <id> is not automatable — no unattended path
    may drive it (FLEET_HARNESS_AUTOMATION off)`. Geprüft wird die Harness, auf der die Zeile
    tatsächlich landen würde, und das ist die EIGENE persistierte Spawn-Wahl des Rows:
    `releaseTaskForMain` fragt `harnessAutomatableFor(harnessOf(taskSpawnOf(t).harness))` — genau
    den Adapter, den `tickDispatch` dieser Zeile mitgäbe. Eine Zeile ohne eigene Wahl fällt auf
    die Rolle ihrer gültigen Karte zurück (`server.ts#cardRoleSpawn`, dieselben Validatoren), sonst
    auf `DEFAULT_SPAWN`, und dort lehnt diese Prüfung nie ab; eine Zeile mit gespeicherter
    fremder Wahl wird HIER abgelehnt, statt freigegeben ewig zu warten (real gesehen an einer
    pi-zai-Zeile).
  - **Deckel** (409): `program release cap reached (N/M released rows not yet started) — let the
    tick start one first`.

### Freigabe als Program-Politik — `manual` | `card-valid` | `all` (Schnitt 3)

Welche `pending`-Zeilen eines Programs der Tick OHNE Einzelfreigabe starten darf, ist eine
Owner-Entscheidung je Program: `POST /api/programs/:id/release` (Owner-Token, **nie** eine Self-Route)
mit `{"release": {"v":1,"policy":"card-valid"}}`, zurück auf den Default mit `{"release": null}`.
Abwesend heißt `manual` — die Welt vor Schnitt 3: nur `queued` startet. Gelesen wird die Politik nur
auf einem AKTIVEN Program (`server.ts#programReleasePolicy`); ein Body einer Self-Route erreicht sie
nie (in `e2e/pins.ts` gepinnt).

`released(t) = queued ODER (card-valid UND alle HART-Bedingungen) ODER all` — und ein Hold sperrt
unter jeder Politik, `queued` eingeschlossen. Das Urteil steht je Zeile im Startplan
(`GET /api/start-plan` → `rows[].release`, `start-plan.ts#releaseVerdict`).

- **HART** (sonst startet nichts von selbst): Fertig-Kriterium (keine `done:`/`answer:`-Lücke) ·
  Prüfweg (keine `verify:`-Lücke) · von der Karte BELEGTE Dateien (mindestens eine, keine
  `surface.files:`/`surface.creates:`-Lücke — der Startplan braucht sie für Kollisionen) · Quelle
  `owner` oder `main` (nur die exakt gebundene MAIN kann `main`-Zeilen filen) · kein `[idee scout-*]`
  (gilt auch unter `all`) · die Karte ist nicht älter als der Brief.
- **HINWEIS** (startet, die Lücke steht in der Start-Note `… · started by policy card-valid — hint: …`):
  fehlende Größe (zählt als mittel) · `surface.symbols`-Lücken · `rolle.*`-Lücken (Default-Spawn) ·
  jede andere Lücke.
- Eine nicht freigegebene Zeile trägt ihren eigenen Grund: `waiting: not released — card-valid needs …`
  bzw. `… held by its MAIN — a release lifts the hold`. Eine `pending`-Zeile eines `manual`-Programs
  bleibt byte-gleich (keine Note).
- Ein Program **ohne exakte, lebende MAIN-Bindung** startet per Politik höchstens EINE Lane:
  `waiting: no bound MAIN to land — one lane at a time`.
- Ein Politik-Start ist eine Freigabe: `releaseTask(…, "machine")` und ein `task_release`-Event
  `<id> program=<pid> by=policy <policy>`. Alle übrigen Gates des Ticks bleiben.

### Sammelfreigabe und Zuordnung — drei Owner-Routen (Freigabe-Schnitt B)

Owner-Token, **keine** Self-Route; Entwurf B aus `docs/messungen/2026-09-15-freigabe-analyse-astra.md` §4/§5.

- `GET /api/programs/:id/release-valid` zeigt je `pending`-Auftrag eines aktiven Programs das
  `card-valid`-Urteil mit harten Gründen (dazu fremdes Repo, nicht automatisierbarer Harness,
  Variantengruppe), weichen Hinweisen, Hold und Scout, listet `queued` getrennt und liefert einen
  `stamp` über IDs, Repo und Brief-/Kartenstand (`server.ts#releaseValidView`).
- `POST /api/programs/:id/release-valid {"stamp","ids"}` gibt genau die genannten IDs frei, deren
  frisch berechnetes Urteil noch freigibt (`releaseTask(…, "owner")`, ein `program_release_valid`-Event),
  antwortet je ID `released | skipped(reason) | conflict` — ein veralteter `stamp` ist 409 mit `conflict`
  für jede ID — und hebt nie einen Hold auf und startet nie eine Lane (`server.ts#releaseValidForOwner`).
- `POST /api/tasks/:id/program {"programId"}` gibt einem `pending`-Auftrag ohne Program ein
  bestätigtes oder aktives Program im Repo dieses Programs (`server.ts#programRepoOf`: Checkout der
  lebenden MAIN, sonst Dispatch-Repo) und schreibt ein `task_program`-Event; `queued`/`sent`/`done`/`archived`,
  eine Zeile mit Program (Umhängen), ein fremdes Repo und ein nicht bestätigtes Program sind 409.
- `POST /api/tasks/:id/spawn {"harness","model","effort"}` setzt mit Owner-Token die persistierte
  Worker-Wahl eines `pending`- oder `queued`-Auftrags neu (`server.ts#taskSpawnFromBody`). Ein leerer Body
  oder drei `null`-Werte entfernen `Task.spawn` und stellen den Default bei Dispatch wieder her. Die
  Route lässt Status, Hold, Karte, Program und Kommentare stehen; `sent` und Variantengruppen sind 409.
  Jede tatsächliche Änderung schreibt `task_spawn` mit alter und neuer Wahl ins Audit.

## Codex permissions — Gründung und Wiederanlauf

`permissions:{sandbox,approval}` ist eine optionale Ausführungsauswahl an den bestehenden Türen:
Owner `POST /api/slots/:id/open` (auch Recycle), `…/open-worktree`, `/api/lanes` (auch Attach),
Program-MAIN-Gründung und Task-`spawn` bei Create/Dispatch. Genau zwei Schlüssel sind erlaubt:
`sandbox: "read-only"|"workspace-write"|"danger-full-access"` und `approval: "on-request"|"never"`.
Absenz wählt für Codex explizit `{sandbox:"danger-full-access",approval:"never"}`; jeder andere
Harness verweigert eine explizite Auswahl mit 400 `permissions unsupported` vor Spawn.
Ungültige Form oder Enum wird mit 400 verweigert; kein Null-Reset, kein Schema-Enum-Passthrough.

`GET /api/sessions` zeigt die gewählte Auswahl als Slot-`permissions`; `GET /api/harnesses` zeigt
`permissions:{status:"supported",sandbox:[…],approval:[…],default:{…}}` für Codex und
`{status:"unsupported"}` für andere Harnesses. Persistenz, Fresh, exakter Resume, Heal, Wake und
Restart halten dasselbe normalisierte Profil. `POST /api/slots/:id/restart` und Self-Succession
akzeptieren optional nur das identische Profil; ein anderes ist 409, Auswahländerung benötigt
Owner-Recycle. Der Owner-Harnesswechsel nimmt bei gleichem Harness ohne Feld dessen Profil mit,
bei neuem Harness validiert er die neue Auswahl; keine Profilübertragung auf neue Worker.

Alte Codex-Slotdaten ohne das Feld werden mit dem bisherigen Vollzugriffsprofil migriert.
Vorhandene fehlerhafte Daten bleiben sichtbar/persistiert als `permissions:{state:"invalid"}` und
verhindern Spawn/Restart, bis ein Owner-Recycle eine gültige Auswahl liefert. Recycle validiert
vor Teardown und übernimmt ausschließlich den neuen Request. Nach externem await muss der exakte
Occupant weiter gelten, bevor Profil oder Spawn publiziert wird.

Die Auswahl steuert nur Codex-Ausführung, keine Fleet-Datensicht, Rollen oder Packs.
Kein CLI-`--profile` und keine globale Konfigurationsänderung: Sandbox/Approval und CWD-Trust
laufen über sitzungsbezogene CLI-Overrides. Supported/Refusal und die begrenzten Werte sind in
`docs/harness-adapter.md` beim Codex-Profil beschrieben; ein unerwarteter Trust-Dialog bleibt ein
Readiness-Refusal, kein automatisches Ja.

## spawn — `POST /api/self/tasks/:id/spawn`

Die exakt gebundene MAIN eines aktiven Programs kann die Worker-Wahl einer eigenen `pending`- oder
`queued`-Zeile mit `{"harness"?,"model"?,"effort"?}` ändern. Dieselbe Funktion wie bei der
Owner-Route validiert das Tripel; ein leerer Body oder drei `null`-Werte entfernen `Task.spawn`.
Die Antwort enthält `{ok:true,task,sessionIdMatch}`; bei unveränderter Wahl zusätzlich
`unchanged:true`. Eine tatsächliche Änderung schreibt `task_spawn` mit Slot und `openedAt` ins
Audit. Die Route startet keine Lane und ändert weder Status noch Hold, Karte oder Program.

```
curl -X POST http://<fleet-host>:<port>/api/self/tasks/<taskId>/spawn \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"harness":"codex"}'
```

Eine Lane, eine fremde Program-Zeile, eine gestartete oder abgeschlossene Zeile und eine
Variantengruppe erhalten 409. Ein ungültiges Modell oder fremdes Body-Feld erhält 400. Die
Bindung wird nach dem Lesen des Bodys erneut gegen Slot und `openedAt` geprüft.

## hold — `POST /api/self/tasks/:id/hold`

Die Gegen-Tür zur Politik: die gebundene Program-MAIN sperrt eine `pending`- oder `queued`-Zeile
ihres EIGENEN Programs gegen jeden Start des Ticks. Body leer oder `{"grund":"…","until":…}`
(`grund` ≤ 500 Zeichen, `until` optional) — nur diese beiden Schlüssel sind erlaubt;
jedes andere Feld ist 400, nichts gehalten (`server.ts#holdGrundFrom`); Program aus der Bindung, Repo
aus dem Checkout, `slot`/`at` aus dem Token. **Ein Hold ohne Grund wird angenommen und trägt
`grund:null` sichtbar** (an der Zeile, im Audit, im Warte-Register von `GET /api/start-plan`): am
2026-09-17 setzten zwei MAIN-Slots 42 Holds in 50 min ohne Grund, und einen Tag später konnte
niemand sagen, was sie aufhebt (`docs/messungen/2026-09-18-queue-durchsatz.md` §b). Idempotent: ein
zweiter Aufruf schreibt einen NEUEN Grund oder ergänzt erstmals `until` (`at` bleibt), sonst nichts.
Eine gesetzte Bedingung lässt sich erst nach Aufheben des Holds ändern. Aufheben:
`POST /api/self/tasks/:id/release` (oder der `▸ queue` des Owners). Eine gehaltene `queued`-Zeile
entlastet den `manual`-Freigabedeckel; das Aufheben über die Self-Route braucht einen freien Platz.
Nicht-Lane-only wie `release`.

```
curl -X POST http://<fleet-host>:<port>/api/self/tasks/<taskId>/hold \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"grund":"wartet auf das Land von <id>, danach prüfen","until":{"kind":"land","task":"<id>"}}'
```

`until` ist eine geschlossene Bedingung mit genau einem Selektor:

- `{kind:"land",task:"<id>"}` wartet auf das Land einer bekannten Auftragszeile, auch bevor deren
  Lane startet; `{kind:"land",slot:<n>}` bindet den Branch der jetzt aktiven Lane;
  `{kind:"land",branch:"fleet/…"}` benennt eine aktive Lane oder ein persistiertes Land im Repo
  der MAIN. Unbekannte/advisory Tasks, ein terminaler Task ohne Land, Selbstbezug, zyklische
  Hold-Abhängigkeiten und unbekannte Branches werden mit benanntem `400 until.land: …` abgelehnt.
- `{kind:"merge",slot:<n>}` nutzt die bestehende Merge-Watch-Zulassung: aktiver Lane-Slot mit
  laufendem oder persistiertem terminalem Merge. Ein schon wahres Terminal feuert sofort.
- `{kind:"audit",sha:"<vollständige Git-Objekt-ID>"}` nutzt die bestehende Audit-Watch-Zulassung
  im Repo der MAIN: persistiertes, laufendes oder eingereihtes Audit dieses Lands. Ein schon
  vorliegendes Audit feuert sofort. Die Watch-Ablehnungen heißen hier `400 until.merge: …` bzw.
  `400 until.audit: …`; ungültige Formen und zusätzliche Selektoren sind ebenfalls 400.

Mit `until` ist ein nichtleerer `grund` Pflicht. Ohne `until` bleibt der bisherige Hold unverändert.
Der Hold speichert `until` und `watchId`; der Watch reserviert das übliche Zustellbudget, erscheint
in `GET /api/self` und mintet genau ein bestehendes `merge-terminal`- bzw. `post-land-audit`-Event
für die haltende MAIN. Land-Watches lesen in `tickWatches` den dauerhaften Land-Beleg, überleben
also das Ende des Ziel-Slots und feuern bei einem bereits belegten Land im nächsten Tick.
Zustellung und Bestätigung laufen wie bei §watch, einschließlich des 60-Sekunden-Idle-Gates.

Die Stau-Lesung nimmt freigegebene Zeilen aus, deren Wartekette an einem MAIN-Hold mit
`until:{kind:"land",task:X}` endet, solange X `queued` oder `sent` ist. X selbst bleibt messbar:
ein hängendes X kann weiter Stau auslösen. Holds ohne `until`, andere Selektoren sowie ein
fehlendes, `pending` oder terminales X geben diese Ausnahme nicht. `STALL_MS` und Eskalation
bleiben unverändert.

`GET /api/start-plan` führt daneben `blockers:[{id,history,zeiten}]`. Diese Tür exponiert die
Warte-Messfelder; `GET /api/tasks` behält seine bisherige Task-Projektion. Die gespeicherte Task-Zeile hält in
`blockers` die `history`: `{freigabe,dispatch,abschnitte}`; jeder Abschnitt ist
`{art,adressat,wurzel,von,bis}` mit Millisekunden-Zeitpunkten, `bis:null` für den offenen Abschnitt.
`art` ist `hold`, `release`, `after`, `wave`, `unchecked`, `collision`, `cap`, `tick` oder `unknown`.
Der bestehende Dispatch-/Sensor-Lauf beobachtet den Plan; nur ein Wechsel von Art, Adressat oder
Wurzel eröffnet einen neuen Abschnitt. Unveränderte Lesungen schreiben weder die Task-Zeile noch
einen Zeitstempel und rufen dafür kein `saveState` auf. Die Lese-Tür ergänzt `history.observedAt`
aus der letzten Beobachtung im Speicher, dem Dispatch oder der letzten dauerhaften Abschnittsgrenze;
ohne diese Basis bleibt es `null`. Freigabe und tatsächlicher Dispatch werden separat gestempelt.
Die Beobachtung ist diskret im Dispatch-Takt: kurzlebige Gründe zwischen zwei Lesungen sind unknown.
Vor der ersten Beobachtung und über einen Neustart hinweg steht eine messbare Lücke ausdrücklich
als `unknown`; das gilt auch für eine startbereite Welle ohne Wartegrund im Register bis zu ihrem
tatsächlichen Dispatch. Bei alten oder erstmals unter Policy beobachteten Zeilen ist `freigabe:null`, niemals
0 Minuten. Nach einem Neustart ist das Ende eines zuvor offenen Abschnitts nur bis zu seiner
letzten gespeicherten Grenze bekannt; sein ungespeicherter Rest wird `unknown`. Die Lese-Tür
schreibt nichts und verlängert keinen Abschnitt bis zur Lesezeit.

Der vorhandene `lane-outcomes.jsonl` erhält `blockerZeiten:[{taskId,zeiten}]`, auch für Wellenfolger.
`zeiten:{freigabe,dispatch,ms,unknown}` summiert die beobachteten Millisekunden je Art; fehlende
historische Messung bleibt `zeiten:null`. Erst nach dem Schreiben des Outcomes werden die Abschnitte
an der Task-Zeile zu `blockerZeiten` verdichtet (`history:null` im Startplan). Aktive Zeilen behalten
ihre Abschnitte bis dahin vollständig; terminale Zeilen unterliegen der bestehenden Queue-/Archiv-
Retention, und der Outcome der bestehenden Ledger-Rotation. Es entsteht kein weiterer Ledger.

**Das Event hebt den Halt nicht auf:** Release bleibt ein eigener Akt der MAIN. Ein erneuter Hold
mit derselben Bedingung erzeugt keinen weiteren Watch; eine Freigabe löscht keine Watch-Abos.

Antwort: `{ok:true, sessionIdMatch, hold:{by:"main",slot,at,grund,until?,watchId?}, task:{id,kind,status,programId}}`,
beim ersten Setzen ein `task_hold`-Event (`… held grund="…"` bzw. `grund=null`), beim Nachtrag
`… regrund grund="…"`; das Aufheben durch die MAIN schreibt `… lifted grund=…`, durch den
`▸ queue` des Owners `… lifted by=owner grund=…`. Ablehnungen: Lane (409 `a lane may not hold a
queue row …`) · Body mit fremdem Feld oder leerem Grund (400) · keine Bindung (409,
`boundProgramForMain`) · unbekannt (404) · fremdes Program (409 `… holds only rows of program <id>`,
das Program kommt aus der Zeile, §Bindung)
· `kind != auftrag` (409) · Status weder `pending` noch `queued` (409) · kein git-Checkout oder
anderes Repo (409).


## review-park — `POST /api/self/tasks/:id/park`

Die gebundene Program-MAIN kann die lebende Lane einer `sent`-Zeile ihres EIGENEN Programs fuer
eine spaetere Review aus dem Slot nehmen. Die Tuer mintet denselben `LaneReviewCandidate` wie
`POST /api/slots/:id/shelve {review:true}` und benutzt unveraendert dessen Zulassung: sauberer,
committeter Baum; die Lane traegt die Zeile; ihr neuester eigener Report ist `complete` und von
ihrer MAIN akzeptiert; kein Merge-, Commit-, Review-, Restart- oder Teardown-Job haelt die Lane.
Die Task-ID kommt aus dem Pfad. Der geschlossene Body erlaubt `note` (auf 500 Zeichen begrenzt wie
an der Owner-Tuer) sowie `hours` als ganze Zahl `1..REVIEW_PARK_MAX_HOURS`; ohne `hours` gilt
`REVIEW_PARK_DEFAULT_HOURS`.

```sh
curl -X POST http://<fleet-host>:<port>/api/self/tasks/<taskId>/park \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"note":"spaeter reviewen","hours":2}'
```

Erfolg: `{ok:true,candidate,sessionIdMatch}`. Die Lane endet, der Worktree bleibt, und alle vom
Candidate benannten Zeilen bleiben `sent` mit `slot:null`. Ablehnungen: Lane-Token und Steward
(409) · keine MAIN-Bindung (409, Wortlaut von `boundProgramForMain`) · unbekannte
Zeile (404) · fremdes Program (409) · Zeile ohne lebende Program-Lane (409) · ungueltige Frist
(400) · danach saemtliche benannten Ablehnungen von `server.ts#mintReviewCandidate`. Der Body kann
weder Slot noch Program nominieren; beides wird aus Zeile und MAIN-Bindung gelesen.


## confirm-cards — `POST /api/self/tasks/confirm-cards`

Die gebundene Program-MAIN (oder der gebundene `⚙ steward`) bestätigt in EINEM Aufruf die
Datei-Fläche, die die **Karten mit gültiger Fläche** ihrer eigenen Zeilen schon nennen
(`card.surfaceValid`: keine `surface.*`-Lücke — eine Lücke in `rolle`, `size` oder `verify` blockiert
das Bündeln nicht, seit 2026-09-13):
`files = card.surface.files`, `filesOrigin:"confirmed"`. Kein Auto-Lift (`docs/queue-wellen-2026-09-06.md`
§7.1.3): ohne diesen Aufruf wird nichts bestätigt, und Prosa-Ableitungen werden nie gehoben.
Handler: `server.ts#confirmCardsForMain`.

```
curl -X POST http://<fleet-host>:<port>/api/self/tasks/confirm-cards \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"ids":["<taskId>","<taskId>"]}'
```

- **Body:** nur `ids` (1–20, eindeutig). Jedes andere Feld ⇒ 400; das Program kommt aus jeder
  Zeile und muss eines der gebundenen sein (ein Stapel darf mehrere eigene Programs umfassen), der
  Repo aus dem eigenen Checkout, die Pfade aus der Karte der Zeile.
- **Ganz oder gar nicht (409, nichts geschrieben):** Lane (`a lane may not confirm a card surface …`),
  keine Bindung (Wortlaut von `boundProgramForMain`), eine Id eines fremden Programs,
  eine Zeile, die nicht auf den eigenen Checkout zielt. Unbekannte Id ⇒ 404.
- **Übersprungen und in `skipped[{id, reason}]` benannt:** keine Karte, eine `surface.*`-Lücke
  (die Lücken stehen im Grund), eine Karte ohne Datei-Fläche,
  bereits bestätigte Fläche (auch die des Owners — sie wird nie überschrieben), Karten-Pfad nicht
  mehr getrackt, `notiz`/`richtung`/`betrieb`, Status weder `pending` noch `queued`.
- **Antwort:** `{ok, sessionIdMatch, confirmed:[{id, files}], skipped:[{id, reason}]}`.
- **Spur:** eine `audit.jsonl`-Zeile `task_cards_confirm` je Batch mit mindestens einer Bestätigung
  (`slot`, `programId`, `ids`, `n`).
- Danach sieht der Wellen-Sensor die Zeilen als bestätigte Fläche (`reasonAgainst` nicht mehr
  `flaeche-nur-abgeleitet`). Die Owner-Tür `POST /api/tasks/:id/files` bleibt und überschreibt.

## notes-assign — `POST /api/self/tasks/:id/notes`

**Eine Notiz als QUELLE an eine Zeile hängen (N3, 2026-09-09).** Bis dahin erreichte eine `notiz`
eine Lane nur über die Datei-Fläche: ein Hinweis, nie ein Auftrag — und ein `erledigt` schloss sie
für JEDE benachbarte Lane. Eine Anheftung ist der fehlende Satz: *diese Quelle, unter dieser Zeile.*

```
curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"note":"<notiz-id>","attach":true}' \
  http://<fleet-host>:<port>/api/self/tasks/<taskId>/notes
```

**Keine lane-only Route** (409 `a lane may not assign a source — …`), wie `release` und aus
demselben Grund. Der Rahmen ist die EXAKTE Bindung: das Program kommt aus ihr (eine Zeile eines anderen
Programs ist 409), das Repo aus dem eigenen Checkout (über Repo-Grenzen reicht die Tür nie), und
`by` wird als `"main"` gestempelt statt aus dem Body gelesen.

Body: `note` (Pflicht) und `attach` (Default `true`; `false` löst die Zuordnung). Ablehnungen, jede
mit ihrem eigenen Satz: eine Id, die keine Queue-Zeile trägt · eine Zeile, die keine `notiz` ist ·
eine archivierte Notiz · ein Ziel, das kein `auftrag` ist · ein Ziel, dessen Status nicht mehr
`pending`/`queued` ist (**die Zuordnung ist eingefroren, sobald eine Lane auf der Zeile gegründet
wurde** — sonst benennte ein später Anhang eine Quelle, die die Lane nie bekam, und ein später
Detach nähme ihr Arbeit weg, die sie schon tut) · der Deckel von 20 Quellen je Zeile. Ein
wiederholtes Anheften derselben Id ist idempotent.

**Ein Detach ist kein Löschen.** Die Notiz behält ihre Zeile, ihren Text, ihren Status und jedes
Urteil, das unter dieser Aufgabe schon gefällt wurde; nur die Zuordnung geht.

**Und eine angeheftete Quelle ist gegen JEDEN Weg geschützt, der ihren Text verschwinden ließe** —
eine Prüfung (`sourceHolders`), drei Türen: `capTasks` räumt sie nicht weg, solange eine
ÜBERLEBENDE Zeile sie nennt (auch eine terminale — die gelandete `done`-Zeile zeigt weiter auf die
Quelle, gegen die sie gearbeitet wurde); `POST /api/tasks/:id/delete` und `/archive` antworten
**409** und nennen die haltenden Zeilen; `POST /api/tasks/:id/kind` verweigert die Umwandlung
`notiz → …` aus demselben Grund. Freigegeben wird eine Quelle ausschließlich durch Detach.

Die OWNER-Tür daneben ist `POST /api/tasks/:id/notes` mit demselben Body und derselben Prüfkette —
eine Funktion hinter zwei Türen, damit die beiden nie zu zwei Politiken auseinanderlaufen.

Der Deckel der Vorschau im Gründungsbrief (5 Zeilen) begrenzt nur die ANZEIGE: jede angeheftete
Quelle steht im Receipt und ist über `GET /api/self/notes` im Volltext erreichbar, die überzähligen
werden im Brief als blanke Ids genannt.



## task full text — `GET /api/self/tasks/:id`

Die lebendig gebundene MAIN liest eine eigene Program-Zeile als `{ok, sessionIdMatch, task}`.
`task` enthält den vollständigen `text`, die Karte (`card`), Brief und Kommentare; die
200-Zeichen-Vorschau von `program-execution` bleibt eine Vorschau. Program und Ziel-Repo kommen
aus Bindung und Checkout. Fremde oder ungebundene Zeile bzw. anderes Repo: 409; unbekannte Id: 404.
Eine Lane liest hier ihre EIGENE Zeile, `taskId` oder `originId` ihres Slots, als `{ok, task}` — ihre
Karte, der Weg zurück, wenn eine Kompaktierung den Brief aus dem Fenster genommen hat (die Lane-Rollenkarte
nennt die Tür). Jede andere Id ist für eine Lane 409 (`a lane may not read another queue row …`), auch eine
existierende (`server.ts#handle`, Route `selfTaskRead`).

## task comment — `POST /api/self/tasks/:id/comment`

Body: `{"text":"<Kommentar>"}`. Dieselbe MAIN-/Program-/Repo-Klammer wie die Brief-Tür,
aber in jedem Zeilenstatus zulässig. Die gemeinsame Kommentarlogik begrenzt Text auf
`MAX_COMMENT_TEXT` (2000 Zeichen), trimmt ihn und weist leeren Text mit 400 ab. Andere Body-Felder
sind 400. Der gespeicherte Kommentar trägt `by:"main"` und `slot` aus der Session, nie aus dem Body;
er überlebt einen Restart mit dieser Herkunft. Der gemeinsame Kommentar-Deckel bleibt wirksam.
Die Antwort enthält `{ok, sessionIdMatch, comment}`. Diese Tür fügt einen Kommentar hinzu;
sie liefert ihn nicht in eine Lane-Pane aus. Fremde Zeile/Repo oder Lane: 409; unbekannte Id: 404.

### Ansatzantwort auf den Advisory-Review

Eine gültige Karte mittlerer oder großer Größe setzt bei ihrer Geburt (Author-Karte an beiden
Create-Türen oder Text-Kopfzeilen im Karten-Sweep) `review:"advisory"`, sofern die Aufgabe
`pending|queued` ist und noch keine Review-Entscheidung hat. Kleine Karten bleiben unverändert;
`review:"none"` beziehungsweise `null` entfernt weiter das Feld und speichert `reviewDefaultOff:true`
als Opt-out, auch über Restart. Die Owner-Create-Tür akzeptiert die Review-Wahl; die MAIN setzt sie an ihrer bestehenden Brief-Tür. Gesendete Zeilen
werden vom Default nicht berührt; der vorhandene Reviewer und seine Ticks bleiben die Ausführer.

Der Reviewer bekommt ZIEL, DONE, Dateien und Symbole der FLAECHE wörtlich als Kartendaten im
bestehenden Prompt. Zusätzlich zum unveränderten Code-Review beantwortet er die binäre Frage
`ansatz:"ok"|"ueberdenken"`. Im Zweifel gilt `ok`. Ein `ueberdenken` zählt nur, wenn `anker` exakt
`ZIEL: <Kartenwert>` oder `DONE: <Kartenwert>` zitiert oder einen realen Diff-Dateipfad außerhalb
der Karten-Dateifläche (einschließlich deklarierter neuer Dateien) nennt. Sonst führt der Parser
es als `ok`. `begruendung` enthält bei `ueberdenken` genau einen Satz ohne Fix-Vorschlag;
bei `ok` bleibt sie leer. Alte oder unlesbare Reviews tragen keinen Ansatzbefund.

Das `lane-review`-Event speichert diese drei Felder neben `diffSha`. Je Task zeigen die
Program-Projektion und die erfolgreiche MAIN-Land-Antwort `ansatzReviews` mit `eventId`,
`answerOwed`, `answerDoor` und `answerPrefix`. `ueberdenken` blockiert keinen Land.
Die Pflicht bleibt auch nach Event-Ack, Land und MAIN-Wechsel sichtbar. Nur die aktuell gebundene
MAIN schließt sie über die vorhandene Kommentar-Tür mit
`{"text":"Ansatz <eventId>: <ein Satz>"}`. Event, Task und Program müssen exakt zusammenpassen;
falsche Referenzen oder mehrere Sätze sind 400. Ein gewöhnlicher Kommentar oder Owner-Kommentar
schließt nichts. Die erste passende Antwort wird am Event als `answer{text,at,slot,commentId}`
gespeichert und überlebt Kommentar-Kappung und Restart.

Bei Lane-Ende misst der bestehende Outcome-Pfad für jedes `ueberdenken` den Folge-Diff:
`changedAfterReview:true|false|null`, `followupPatchId` und `followupAt` am Event.
`null` bedeutet nicht gemessen, niemals keine Änderung. Gemessen wird die Inhaltsänderung per
Patch-ID, keine Wirkung oder Kausalität einer Reparatur. Alle vorhandenen Ansatzbefunde samt
Änderungsmessung werden zusätzlich in `LaneOutcome.ansatzReviews` archiviert, damit Action-Rate
und `ueberdenken`-Quote nach Event-Kappung auswertbar bleiben. Ein Review, das beim Lane-Ende noch
läuft, bleibt eine ungemessene Grenze. Offene Antwortpflichten werden nicht durch Event-Kappung
entfernt; geschlossene und am Ende gemessene Events folgen der bestehenden Retention.

## task withdraw — `POST /api/self/tasks/:id/withdraw`

Body: `{"grund":"<Pflicht-Grund>","beleg":"<optionaler Beleg>"}`. Die gebundene MAIN archiviert
nur eine eigene **pending** Zeile im eigenen Repo. `queued`, `sent` und terminale Zeilen: 409;
Lane oder fremde Zeile/Repo: 409; unbekannte Id: 404. Eine noch als Quelle angeheftete Notiz ist
409, bis sie abgehängt wurde. Fehlender/leerer Grund oder ungültiger Beleg: 400, ebenso fremde
Body-Felder. `taskDispositionFromBody` prüft die bestehenden Grenzen (Grund 500, Beleg 2000 Zeichen).
Die gemeinsame Archivlogik speichert die Disposition mit `by:"main"`, `slot` und Server-Zeit;
diese Herkunft bleibt nach Restart auch im Archiv erhalten. Owner-Dispositionen bleiben
`by:"owner"` ohne Slot. Antwort: `{ok, sessionIdMatch, task}` mit `status:"archived"`.

## brief — `POST /api/self/tasks/:id/brief`

**Den Brief einer EIGENEN Program-Zeile schärfen, und den Schreiber am Datensatz nennen (ACP-25,
2026-09-11).** Bis dahin hatte eine Session, die eine Queue-Zeile präzisieren wollte, genau eine
Tür: die Owner-Tür `POST /api/tasks/:id/brief`. Die schreibt hart `model` = `owner` und `edited` = `true`, und
beide Renderstellen machen daraus die Worte `edited by the owner` und `· yours`. Wer den Bearer
hält, aber nicht der Owner ist, erzeugte damit **zwangsläufig eine Falschaussage über eine Person** —
und eine, die ein Leser nicht als Verdacht liest, anders als `suspect: owner-token-outside-board`
auf einer Land-Notiz. Der bisherige Ausweg (die Herkunft als erste Zeile IN den Brieftext) trägt,
muss aber jede Session neu einhalten; ein Feld muss das nicht.

```
curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"text":"<die exakten Bytes, die die Lane bekommen soll>"}' \
  http://<fleet-host>:<port>/api/self/tasks/<taskId>/brief
```

**Keine lane-only Route** (409 `a lane may not sharpen a brief — …`) — und dieser Ausschluss ist der
lauteste der Familie, nicht der leiseste. Zwei bestehende Doktrinen zeigen in dieselbe Richtung: der
Brief IST die Arbeitsanweisung, auf die eine Lane gegründet wurde, also schriebe eine Lane an der
eigenen Zeile **ihren eigenen Auftrag um** — genau das, wogegen `criterion` propose von
promote trennen („the producer must not be the one who rewrites the work order it was measured
against"); und an einer FREMDEN Zeile ist es Lane-schreibt-für-Lane, die Kopplung, die
`/api/self/watch` ablehnt, weil nur der Owner sie sichtbar machen kann. Der `⚙ steward` ist **nicht**
ausgeschlossen (wie bei `release`/`notes`/`tasks`): ausgeschlossen ist er dort, wo eine stehende
Rolle einen TERMINALEN Akt als MAIN eines Programs täte (`land`, `succeed`, `retire`) — Schärfen ist
weder terminal noch programmübergreifend, und eine ungebundene Session lehnt die Bindung ohnehin ab.

**Der Rahmen ist der seiner Nachbarn, wörtlich:** das Program kommt aus der BINDUNG (nie aus dem
Body), das Repo aus dem eigenen Checkout, die Zeile muss ein `auftrag` dieses Programs sein und
`pending` oder `queued` — ab `sent` stehen die Bytes schon in einer Pane, und ein späterer Umschrieb
hieße, der Datensatz widerspräche der Lane, die er gegründet hat. **Eine Ausnahme (5a515516 3b):**
die `sent`-Zeile einer Lane, die ein keep-Land hält (`worktree.keptAt`, `server.ts#keptLaneRow`) —
deren nächste Charge IST ein neuer Auftrag auf derselben Zeile. Jede andere `sent`-Zeile bleibt 409.
Der Rebrief stellt nichts in die Pane zu; die Nachricht an die Lane schickt die MAIN selbst.

**Der Body ist GESCHLOSSEN:** nur `text`, `card` (seit 5a515516 3b, Absatz unten) und — seit 2026-09-14 — `review` (`"advisory"` | `"none"`,
die Review-Bitte der Zeile, `docs/queue-analyst.md` §3c; das Verdikt kommt dann als FleetEvent
`lane-review` in DEINE Pane und wird wie jedes Event über `POST /api/self/events/:id/ack` quittiert —
es ist beratend und gated deine Landung nicht). `by`, `model`, `edited` werden mit 400 abgelehnt statt
verworfen — ein still ignoriertes Feld ist ein Feld, das der Aufrufer für berücksichtigt hält, und
genau diese drei sind die, deren ganzer Sinn ist, dass ein Aufrufer sie nicht benennen kann. Der
Autor wird aus dem Slot des Tokens gestempelt.

**Und sie überschreibt den Owner nicht.** Ein gepinnter Brief mit `by` = `owner` wird abgelehnt; ein
gepinnter Brief **ohne** Autor ebenso, mit eigenem Satz — der entstand, bevor Autoren aufgezeichnet
wurden, ist also von dem des Owners nicht zu unterscheiden, und Abwesenheit ist nie Harmlosigkeit.
Überschreibbar sind ein maschinell kompilierter Brief (`edited:false`) und die eigene frühere
Schärfung.

**Was gespeichert wird:** `TaskBrief.by` — ein geschlossenes Paar `"owner" | "main"`, in Form und
Begründung `TaskNotePin.by`. `edited:true` bleibt, was es immer war: der PIN; `by` ist die
Urheberschaft. Die beiden Fakten ritten bis hierher auf einem Boolean.

**Ein so gestempelter Brief ist auch die Reihenfolge der Zeile:** `edited:true` mit `by:"main"` (diese
Tür) oder `by:"owner"` (die Owner-Tür) ersetzt die `NACH`-Angaben des Originaltexts an beiden
Release-Türen und im Startplan (`start-plan.ts#orderTextOf`, Abschnitt `release` oben); ein Brief ohne
`by` liest weiter Text und Brief zusammen.

**ABWESENHEIT IST EIN DATUM, KEIN DRITTER AUTOR.** Ein Brief ohne `by` wurde geschrieben, bevor es
das Feld gab; jede Renderstelle liest diese Abwesenheit exakt so, wie sie vorher `edited` allein las,
weshalb **kein gespeicherter Brief ein Byte anders rendert als vor der Änderung**. Es gibt keine
Migration: der Altbestand wird nicht dadurch ehrlich, dass man ihn nachträglich einem Autor zuschreibt.

**Die dritte Stelle, die mitgezogen wurde:** `BriefSource` im Kontext-Receipt bekam den Wert `main`.
Ein von einer MAIN geschärfter Brief als `owner` verbucht wäre dieselbe Falschaussage an der einen
Stelle, an der sie eine RATE wird. Alte Receipts bleiben, was sie sind — sie tragen ihren Wert schon.

Die Trail-Zeile ist `main_brief` (`<taskId> program=<programId>`), eigenes Ereignis neben
`main_task` und aus dessen Grund: eine Zeile anlegen und die Bytes umschreiben, auf die eine Lane
gegründet wird, sind zwei Akte.

Die OWNER-Tür daneben bleibt **unverändert**: `POST /api/tasks/:id/brief`, jetzt zusätzlich mit
`by:"owner"` gestempelt, damit die Aussage positiv im Datensatz steht und nicht aus einer Abwesenheit
erschlossen werden muss.

**Die Karte folgt dem Brief, an beiden Türen (5a515516 3b, `server.ts#rebriefCard`).** Vor dem
Schreiben wird die Karte aus dem NEUEN Text gelesen, mit den Produzenten der Create-Türen: ein
Body-`card` wie dort validiert (ungültig = 400, nichts geschrieben), sonst die Filing-Köpfe
(`formatCardOf`; ein Hand-Brief ohne Köpfe liest dabei NICHT die Köpfe des Originaltexts). Die neue
Karte trägt den Zeitstempel des Briefs. Gelingt keins von beiden, bleibt die alte Karte mit
`card.stale {reason, briefAt}` stehen, und der Kartensweep liest den Brief (auch die gehaltene
`sent`-Zeile). Solange eine Karte älter als ihr Brief ist (`server.ts#cardBehindBrief`), antworten
beide Release-Türen und beide Land-Routen 409 mit Grund, `cardAt` und `briefAt`; der `outsideSurface`
eines Reports ist dann `null`. Die Antwort der Tür nennt `card {at, valid, model, gaps?, stale?}`.
Die Land-Note trägt `card {taskId, at, briefAt, ziel, verboten, outsideSurface}`: die Karte, gegen
die die gelandete Charge gemessen wurde, VERBOTEN wörtlich (Fall d281c40c).

**Kommentare auf der Zeile erreichen die Lane (S3, seit 2026-09-19).** Der 409-Satz oben empfiehlt
seit langem, eine Anmerkung statt als Brief-Umschrieb als Kommentar auf die Zeile zu stellen
(`POST /api/tasks/:id/comment`) — aber keine Lane hat je einen gesehen (Messung
`docs/messungen/2026-09-17-queue-felder-und-ihre-leser.md` §3: 55 Kommentare auf 32 Zeilen, 7
davon `pending`). Jetzt trägt der Gründungsprompt sie als **eigenen, gekappten Block HINTER dem
Brief** (`wave-brief.ts#renderRowComments`): hinter, nicht in ihm, weil der Brief freigegebene
Bytes ist und als solche genehmigt wurde — dieselbe Trennung, die `Task.comments` in
`server/types.ts` begründet. Der Block heißt `--- KOMMENTARE AUF DIESER ZEILE ---`, listet die
Anmerkungen in ihrer Reihenfolge (je max. 2000 Bytes, gesamt 2400 Bytes Budget) und NENNT die Zahl
der ausgelassenen Kommentare, wenn die Kappung greift — ein stiller Stutz wäre eine Behauptung
darüber, was der Owner noch geschrieben hat. Eine Anmerkung bis 2000 B (der Speicher hält
`MAX_COMMENT_TEXT` = 2000) kommt ganz an; was ein Budget dennoch kürzt, endet im Brief mit
`[gekuerzt: <n> B fehlen — den vollen Text liest du ueber GET /api/self/memory?view=work, Feld
tasks.rows[].comments]` (seit 2026-10-10; vorher endete eine Anmerkung nach 500 B mit bloßem „…"). Kein Autor-Feld in diesem Schnitt (unter der
Schnittlinie der Messung, Nachsatz erst wenn ein Leser dafür existiert). **Ohne Kommentar ist der
Gründungsprompt byte-gleich zur Zustellung davor** — das ist Pin, nicht Absicht
(`e2e/pins.ts`, S3-Regeln). Eine Welle trägt die Kommentare je Zeile in deren ZEILE-Abschnitt;
dieselbe Renderer, derselbe Deckel.


## files-proposal — `POST /api/self/tasks/:id/files-proposal`

**Die VORSCHLAGS-Hälfte des Datei-Flächen-Paares (W2, 2026-09-07).** Du schlägst vor, welche
Dateien eine BESTEHENDE `auftrag`-Zeile anfasst; bestätigen kann das nur der Owner am Board. Die
Zeile wird dabei nicht gesplittet, nicht archiviert und in keinem anderen Feld angefasst — der
Vorschlag liegt NEBEN der Fläche, nie darin.

```
curl -X POST http://<fleet-host>:<port>/api/self/tasks/<taskId>/files-proposal \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"files":["server.ts","src/client.ts"]}'
```

**Diese Route ist NICHT lane-only und NICHT nicht-lane-only — eine Lane darf sie, und das ist
Absicht.** Sie ist die eine Ausnahme neben `tasks`, `release`, `land` und `attention`, und der
Grund ist dieselbe Regel andersherum gelesen: eine Lane füllt nicht die Queue, auf die sie
gegründet wurde, aber die Lane, die das Repository liest, ist die billigste ehrliche Quelle dafür,
auf welchen Dateien eine Zeile steht. Vorschlagen kostet die Zeile nichts. Die „one edge per
role"-Grenze liegt darum auf dem BESTÄTIGEN, und das ist eine Owner-Route hinter dem Owner-Token
(`POST /api/tasks/:id/files`): ein Self-Token bekommt dort 401, und ein Self-Spiegel davon
existiert nicht.

- **Ein einziger stehender Vorschlag pro Zeile.** Ein zweiter Aufruf überschreibt den ersten,
  Ein zweiter Vorschlag ersetzt den vorherigen.
- **`by` kommt vom Server, nie aus dem Body**: eine Lane wird nach ihrer Branch benannt, jede
  andere Session nach ihrem Label. Eine Provenienz, die der Aufrufer diktieren kann, ist keine.
- **`unknownPaths` MELDET, es gated nicht.** Drei Zustände, und sie dürfen nie kollabieren:
  fehlend = der getrackte Baum des Ziel-Repos war nicht lesbar (NICHT „alles getrackt"), `[]` =
  geprüft und alles getrackt, eine Liste = genau diese Pfade trackt das Repo nicht. Ein Pfad, den
  die Arbeit erst ANLEGT, ist der normale Fall dafür — deshalb lehnt die Route nicht ab.
- Antwort bei Erfolg: `{ok:true, proposal:{files,at,by,unknownPaths?}, unknownPaths}`.
- **Zweite Quelle desselben Feldes (2026-09-17):** `Task.filesProposal` wird nicht mehr nur hier
  geschrieben. `POST /api/self/tasks` nimmt beim MINT einer `auftrag`-Zeile eine optionale
  `files`-Liste und parkt sie über dieselben Bausteine (`normFileList`, `untrackedAmong`,
  `filesProposalBy`) als Vorschlag — für den Fall, dass die MAIN die Fläche schon kennt, während
  sie die Zeile schreibt, und sonst zweimal anklopfen müsste. Diese Route bleibt der Weg für eine
  BESTEHENDE Zeile. Beide schreiben ausschließlich `filesProposal`, beide buchen
  `task_files_propose`, und die Promote-Hälfte bleibt in beiden Fällen allein die Owner-Tür unten.
  Vertrag der Mint-Quelle: §tasks.
- Ablehnungen:
  - **unbekannter Self-Token** (401, mit der flachen 400-ms-Verzögerung wie überall).
  - **unbekannte Zeile** (404): `unknown task`.
  - **`kind != auftrag`** (409): `<kind> is advisory — only an auftrag row carries a work surface
    to bundle by`.
  - **Status weder `pending` noch `queued`** (409): `task is <status> — a surface is proposed while
    the row is still open`.
  - **leere oder unbrauchbare Liste** (400): `files must be a non-empty list of repo-relative
    paths`. Gekappt wird auf `MAX_REFINE_FILES` (20) Pfade à 300 Zeichen, wie jede andere
    deklarierte Fläche hier.

Die Owner-Seite (`POST /api/tasks/:id/files`, Owner-Token) schreibt `{files, filesOrigin:
"confirmed"}` auf dieselbe Zeile: mit leerem Body bestätigt sie den stehenden Vorschlag, mit
`{"files":[…]}` die eigene Liste des Owners, mit `{"accept":false}` verwirft sie den Vorschlag und
lässt die Fläche unberührt. Warum das überhaupt eine Tür braucht: `filesOrigin:"confirmed"` hatte
historisch nur einen Schreiber beim Erzeugen neuer Zeilen —
gemessen am 2026-09-07 trugen 0 von 48 offenen `auftrag`-Zeilen `confirmed`, und der
Landewellen-Sensor lieferte darum 44 Wellen der Größe 1, jede mit dem Grund
`flaeche-nur-abgeleitet` und 0 s Ersparnis. Eine Fläche wird NIE automatisch von `derived` nach
`confirmed` gehoben; das tauft eine Prosa-Vermutung in einen Fakt um.

**NACHTRAG 2026-09-12 — die abgeleitete Liste ist jetzt am Board bestätigbar, Pfad für Pfad.** Der
`{"files":[…]}`-Arm oben hatte am Board bis dahin genau einen Produzenten: einen geparkten
Vorschlag. Eine Zeile, die schon eine MECHANISCH ABGELEITETE Liste trug, konnte der Owner nur
bestätigen, indem er sie abtippte — gemessen am 2026-09-12 über 42 offene `auftrag`-Zeilen: 42
Wellen der Größe 1, 0 `confirmed`. Seitdem zeigt `src/client.ts#renderQueueDetail` die vorhandene
`derived`-Liste auch OHNE Vorschlag zur Bestätigung an. Zwei Eigenschaften sind der Inhalt des
Schnitts, nicht Kosmetik:

- **Jeder Pfad ist einzeln ABWÄHLBAR** (Checkbox, Default an). Grund ist dieselbe Messung: die
  abgeleitete Liste trägt KOMMANDO-ERWÄHNUNGEN als Pfade — 17 der 42 Flächen nannten
  `e2e-isolated.sh`, 18 `e2e/pins.ts`, meist weil der Brief die Verify-Zeile zitierte. Eine
  Bestätigung der rohen Liste würde genau diese Erwähnungen zu Fakten taufen.
- **Gesendet wird exakt die verbleibende Auswahl**, am Klick von den angehakten Boxen gelesen, über
  dieselbe Route und denselben `via owner`-Auditpfad wie eine getippte Liste. Eine LEERE Auswahl
  sendet nichts und sagt es — sie ist keine leere Fläche.

Kein Auto-Bestätigen, keine neue Route, kein neues Feld: die Route nahm eine benannte Liste schon
vorher an. Beweise: `e2e/tasks.ts` (w2/3b) für die Teilmenge, ihren Ledger-Eintrag und das Wiring,
plus den Reload-Check in (4) — die Prosa der Zeile nennt den abgewählten Pfad weiterhin, und
`confirmed` ERSETZT die Ableitung (`task-metadata.ts#deriveTaskMetadata`), statt sich mit ihr zu
vereinigen, sonst stünde der abgewählte Pfad nach dem nächsten Boot wieder da.



## notes — `GET /api/self/notes`, `POST /api/self/notes/:id/verdict`

**Die Notizen, die DEIN Gründungsbrief mitgebracht hat, im Volltext — und dein Urteil darüber**
(N2, `docs/notizen-verarbeitung-2026-09-06.md` §3). Der Brief nennt sie als eine Zeile je Notiz (Id
+ erster Satz + geteilte Dateien); hier stehen sie ganz.

```
curl -s -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  http://<fleet-host>:<port>/api/self/notes
curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"verdict":"erledigt","text":"<ein Satz, warum>"}' \
  http://<fleet-host>:<port>/api/self/notes/<id>/verdict
```

**Lane-only** (409 `not a lane — …`, nie 401) wie `drift`/`gate`/`criterion`/`verify-intent`/
`suite-offer`, und aus demselben Grund: beide Antworten sind über den EIGENEN Kontext-Receipt
definiert, und eine Session ohne Gründungs-Dispatch hat keinen.

**Die Berechtigungsgrenze ist der RECEIPT, nicht die Queue.** Du liest und beurteilst genau die
Ids, die dein eigener Dispatch geliefert hat — nie die 127 pending Zeilen, nie die fünf einer
anderen Lane. Eine fremde Id antwortet **409** (nicht 404: die Existenz zu verschweigen läse sich
als „die Notiz ist weg" und schickte dich eine Löschung suchen, die nie stattfand).

`GET` antwortet `{notes, receipts, gone?, verdicts}`; jede Notiz trägt zusätzlich `explicit`,
`taskIds`, `judgeableUnder` und ihre `verdicts` (die Task-Urteile, die auf ihr stehen). **`receipts` trennt zwei Abwesenheiten, die
beide als leere Liste erscheinen:** `notes: []` mit `receipts: 0` heißt „kein Dispatch dieser Lane
steht im Ledger" (ein vom Owner geöffneter Worktree, ein Receipt von vor N1), `notes: []` mit
`receipts: n` heißt, der Join hat auf deiner Fläche nichts gefunden. `gone` nennt Ids, die der
Receipt trägt und die Queue nicht mehr hält.

`POST` nimmt `verdict` (`erledigt` | `widerlegt` | `offen`; alles andere **400**) und `text`
(ein Satz, Pflicht, max. 2 000 Zeichen — ein Urteil ohne Satz ist kein Bericht). **Die Branch kommt
aus der Token-Zeile und kann im Body nie benannt werden** — dieselbe Regel wie `filesProposal.by`.

**ZWEI ARTEN VON QUELLE, ZWEI ARTEN VON URTEIL (N3, 2026-09-09).** Der Brief liefert dir Notizen auf
zwei ganz verschiedene Weisen, und die Antwort auf sie ist nicht dieselbe:

- **Datei-Fläche** (die Notiz teilt eine Nicht-Naben-Datei mit deiner Fläche — niemand hat sie
  gewählt): du berichtest wie bisher OHNE `taskId`. Der Server schreibt einen `TaskComment` mit
  `from: <deine Branch>`, und ein `erledigt` schließt die Notiz beim nächsten Land dieser Branch.
  Das ist die alte, GLOBALE Bedeutung, und sie bleibt für diese Notizen unverändert.
- **Angeheftete Quelle** (der Owner oder eine gebundene Program-MAIN hat die Notiz an EINE Zeile
  gehängt; der Brief schreibt `- notiz <id> · zu <zeile> · …`): du berichtest **mit `taskId`**, und
  zwar mit einer der Zeilen, unter denen dein eigener Receipt sie geliefert hat. Ohne `taskId`
  antwortet die Route **409** und nennt die Zeilen — ein per-Aufgabe gemeinter Bericht darf nie
  still zu einem globalen Urteil werden.

Der Schlüssel ist `(noteId, taskId, branch)`. Ein zweiter Bericht unter demselben Schlüssel
**ersetzt** den ersten (nur das jüngste zählt, und das ist eine Eigenschaft des Speichers, keine
Regel für Leser). Ein Task-Urteil landet in `Task.verdicts` der Notiz, NIE in `comments` — damit
kann weder der Kommentar-Deckel noch ein Löschen eines fremden Kommentars ein maßgebliches Urteil
zerstören, und der Legacy-Abschluss kann es nie als globales lesen.

**Zwei Ablehnungen, die dasselbe sagen wie das Land:** eine `taskId`, unter der dein Receipt die
Notiz nicht geliefert hat, ist **409**; eine Zeile, die deine Lane nicht mehr TRÄGT (ein
`wave/split` hat sie zurückgegeben), ebenfalls **409** — LESEN darfst du sie weiter (der Receipt
ist Geschichte, und Geschichte bleibt lesbar), nur neu beurteilen nicht. `GET` sagt beides:
`taskIds` ist die Zuordnung des Receipts, `judgeableUnder` die Teilmenge, die noch offen ist.

**Er ändert KEINEN Status, und die Antwort sagt das** (`effective`). Was ein `erledigt` bewirkt,
hängt davon ab, welche der beiden Arten es ist — und das ist der Kern:

- **Task-Urteil:** wirksam wird es beim Land **genau dieser Zeile**, und dann trifft es **nur diese
  VERWENDUNG**. Der Land-Pfad stempelt `landedAt` + `landedSha` auf den Eintrag; die Notiz behält
  ihre eigene Zeile, ihren Status und jede andere Zuordnung. **Eine angeheftete Quelle wird nie
  automatisch geschlossen** — sie ist EIN Text, an dem mehrere Arbeiten hängen, und „A ist damit
  fertig" sagt nichts über B. Ob die QUELLE erledigt ist, entscheidet der Owner auf der Zeile.
- **Globales Urteil** (unangeheftete Notiz, Flächen-Treffer): unverändert die alte Bedeutung — das
  nächste Land dieser Branch setzt die Notiz auf `done` mit
  `note: "erledigt durch Land <sha7> (<branch>)"`.

**Und der globale Weg kommt nie am Scope vorbei:** trägt eine Notiz eine Zuordnung ODER irgendein
Task-Urteil, ist der Legacy-Abschluss für sie gesperrt. Sonst könnte dieselbe Branch, die eine Zeile
bewusst per Aufgabe beurteilt hat, dieselbe Notiz über einen älteren globalen Kommentar doch noch
für alle schließen.

Ein Urteil unter einer Zeile, die dieses Land nicht trägt, bewegt nichts. Stirbt die Lane
(`killed`, `shelved`), bleibt alles stehen und der Eintrag bleibt ungestempelt. `widerlegt` und
`offen` bewegen nie einen Status — sie sind Lesestoff für den Owner.

**Der Deckel VERWEIGERT, er verdrängt nicht.** Eine Notiz hält höchstens 50 Task-Urteile. Derselbe
Schlüssel `(taskId, branch)` ist immer schreibbar; ein NEUER Schlüssel auf vollem Bestand antwortet
**409** und nennt die Zahlen. Weichen darf nur nachweislich entbehrliche Historie: ein Eintrag,
dessen Zeile gar nicht mehr auf der Queue steht und den darum kein Land je wirksam machen kann.

**Und unabhängig davon stempelt jedes Land die pending Notizen desselben Repos, deren Fläche eine
Nicht-Naben-Datei seines Diffs enthält**: `touched: [{sha, branch, at}]`, neueste zuerst, Deckel 5.
Naben (`server.ts`, `e2e/pins.ts`, `AGENTS.md`, `CLAUDE.md`) sind ausgeschnitten, sonst stempelte
jedes Land jede offene Notiz. Ein Land ohne bekannte Integrations-Shas (beide Owner-⏏-Pfade landen
bereits integrierte Arbeit) misst nichts und schreibt nichts — **Abwesenheit heißt: nichts
aufgezeichnet, nie: unberührt.**



## wave/split — `POST /api/self/wave/split`

**Der Rückweg einer WELLEN-Lane (W3, 2026-09-07).** Du trägst n Queue-Zeilen und landest EINMAL.
Diese Tür gibt genau die Zeilen zurück, die nicht in diese Welle gehören — der Rest bleibt bei dir
und landet wie geplant.

```
curl -X POST http://<fleet-host>:<port>/api/self/wave/split \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"ids":["<zeile>"],"reason":"<warum sie nicht in diese Welle gehört>"}'
```

**Lane-only**, und das ist die entgegengesetzte Reichweite zu `files-proposal` darüber, aus einem
Grund, der dieselbe Regel noch einmal ist: einen Vorschlag zu parken kostet die Zeile nichts,
diese Tür schreibt einen QUEUE-STATUS. Also darf nur die Lane, die die Zeilen tatsächlich HÄLT,
ihn schreiben — und sie erreicht über diese Tür keine Zeile außerhalb ihrer eigenen Welle.

**Warum es sie gibt.** `docs/queue-wellen-2026-09-06.md` §5 schneidet S3 all-or-nothing („ein
Abbruch lässt alle n auf `queued`"). Der Owner hat am 2026-09-07 die zwei Fälle benannt, die diese
Form nicht deckt, weil sie erst IN der Lane sichtbar werden: die Fläche war zu KLEIN (das Gate
bleibt korrekt — `server.ts#verifyPlanFor` klassifiziert den tatsächlichen rebasten Diff, nicht die
deklarierte Fläche — aber der Leser bezahlt den Bisect) oder zu GROB (das Bündel ist schlicht
falsch). Für beide ist Abbrechen die falsche Antwort und Mitmachen auch.

- **`queued`, nicht `pending`, und anders als bei einem ABBRUCH.** Diese Zeilen WAREN freigegeben;
  die Lane behauptet nur, dass sie hier nicht hingehören, nicht dass sie neu zu beurteilen wären.
  Ein Lane-Abbruch (`detachSlotTasks`) behält seine eigene Antwort — `pending`, zurück zum Owner —
  weil dort niemand für die Zeilen spricht. Die Notiz dieser Rückgabe misst den Branch
  (`server.ts#laneClosedNote`, `git cherry <base> <branch>`), statt aus einem fehlenden
  `recordLand` auf „requeue if still wanted" zu schließen: liegen alle Commits schon auf der Basis
  (Hand-Merge, Folger mit `FLEET_LANDS='0'`), sagt sie das; kann die Probe nicht laufen, sagt sie
  UNBEKANNT.
- **`reason` ist Pflicht** (max. 200 Zeichen, die Länge der Queue-note, in die er wandert). Eine
  Zeile, die ohne Grund zurückkommt, ist von einer nicht zu unterscheiden, zu der die Lane nicht
  gekommen ist — und würde auf derselben Fläche neu gebündelt, die gerade nicht gereicht hat.
- **Mindestens eine Zeile bleibt.** Alle zurückzugeben ist kein Split, sondern ein Abbruch, und der
  gehört in den Report.
- **Der Kopf wandert mit**, falls er selbst zurückgeht: `s.taskId` benennt die Zeile, an die jede
  Provenienz dieser Lane bindet, also muss sie eine sein, die die Lane noch trägt — die nächste in
  der festen Reihenfolge der Welle.
- Antwort bei Erfolg: `{ok:true, kept:[…], returned:[…], head:"<taskId>"}`.
- Ablehnungen:
  - **unbekannter Self-Token** (401, flache 400-ms-Verzögerung wie überall).
  - **keine Lane** (409): `not a lane — only the lane holding a wave can split it`.
  - **leere/doppelte ids oder fehlender Grund** (400).
  - **keine Welle** (409): `this lane carries no wave — there is one row here, and giving it back
    is an abort, which belongs in your report`.
  - **eine id außerhalb der eigenen Welle** (409), mit der Welle im Body.
  - **alle Zeilen** (409): `that is an abort, not a split`.
  - **die Lane hat schon berichtet** (409): ein Fleet-Report mintet die Provenienz aus `s.taskId`,
    und ein Split hinter einem Report ließe ihn eine Zeile benennen, die die Lane nicht mehr trägt.

Die Owner-Seite ist `POST /api/wave/dispatch` (Owner-Token, kein Self-Spiegel): `{"ids":[…]}` mit
2 bis `LAND_WAVE_ROWS_MAX` (6) Zeilen, deren Kartengrößen (klein = 1, mittel = 2, gross = 3, ohne
Größe = mittel) zusammen höchstens das Wellen-Budget wiegen (`FLEET_LAND_WAVE_BUDGET`, Default
`LAND_WAVE_BUDGET_DEFAULT` = 5; darüber 400 mit Budget und Summe). Sie prüft die Menge gegen den Sensor selbst — die ids
müssen EXAKT eine Welle sein, die `task-land-waves.ts` in diesem Moment projiziert, sonst 409 mit
dem, was der Sensor stattdessen sagt. Automatische Wellenbildung im Tick gibt es NICHT; sie steht
ausdrücklich unter der Schnittlinie von §5.

## inbox — `GET /api/self/inbox`, `POST /api/self/inbox/:id/read`

Der **dauerhafte Rückkanal des PROGRAMS**, nicht der einer Session. Ein Eintrag ist ein ZEIGER auf
eine Zeile, die es schon gibt (Attention-Antwort, Fleet-Report, rotes Audit, fremd gelandetes Commit,
Owner-Eingabe in eine Lane); er kopiert keinen Text
und nennt **keinen Empfänger**. Wer beim Lesen die gebundene MAIN des Programs ist, liest ihn —
darum überlebt ein Eintrag eine Succession, während ein Watch, ein FleetEvent und eine offene
Attention eines **aktiven** Programs ebenfalls an die Nachfolgerin übergeht. Ein Owner-Kill
refused die offene Attention dagegen weiter mit `requester session ended`. `readBy` ist eine
**Quittung**, kein Schlüssel: keine Route filtert an ihr.

**Attention bei Succession: UMHÄNGEN, nicht nur überleben (seit 2026-09-13).** Bis dahin überlebte
eine offene Attention nur den Handoff-Teardown der Vorgängerin selbst; die Zeile nannte weiter den
toten Occupant, und der NÄCHSTE Reconcile (irgendein anderer Slot-Teardown, ein Boot) refuste sie
mit `requester session ended` — 9 von 9 Refusals im Bestand, dieselbe S12-Frage dreimal gestellt.
Jetzt setzt der Bindungs-Schnitt in `server.ts#succeedProgramMain` `requester` jeder offenen Zeile
des Programs auf die Nachfolgerin (Audit-Wort `attention_rebound`), und `reconcileAttention` tut
dasselbe für jede Zeile, deren Fragesteller weg ist, wenn die Lineage des Programs dessen Eintrag
als `endedBy: "succeed"` führt und die aktuelle Bindung lebt (`attentionSuccessorFor`). Folge für
die Nachfolgerin: stellt sie denselben Satz erneut, bekommt sie `existing: true` statt eines
Zwillings — und die Zeilen zählen gegen IHREN Deckel von 5 offenen. Ein Owner-Kill schreibt nie
`succeed` und refused weiter; eine recycelte Slot-Nummer ist kein Occupant und erbt nichts.

```
curl -s -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) http://<fleet-host>:<port>/api/self/inbox
curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  http://<fleet-host>:<port>/api/self/inbox/<entry-id>/read
```

- **Scope: Program-gebunden, Nicht-Lane.** Beide Verben lesen **keinen Body** — das Program kommt aus
  der Bindung (`boundProgramForMain`), der Eintrag aus dem Pfad. Eine MAIN mehrerer Programs wählt
  das gelesene mit `GET /api/self/inbox?program=<id>` unter ihren eigenen; die Quittung braucht keine
  Wahl, der Eintrag nennt sein Program (§Bindung).
- **Antwort GET:** `{program, unread, dropped, entries: [{id, kind, at, ref, readBy, readAt,
  subject}], unknown: []}`, **neueste zuerst**. `kind` ist genau eines von `attention-answer` ·
  `fleet-report` · `audit-red` · `ambient-land` · `card-verdict` · `text-proposal` (der Owner hat einen
  Textvorschlag DIESES Programs bestätigt oder abgelehnt; `subject` ist der Vorschlag mit `status` und
  `decisionReason`, §program-text) · `owner-input` · `compaction` (je ein eigener Absatz unten). `subject` ist die aufgelöste Zeile selbst (Attention- bzw.
  Report-Zeile) oder `null`; löst ein `ref` nicht mehr auf, steht daneben eine Zeile in `unknown`
  (`entry <id> names a <kind> row that is no longer present (retention)`) — beide Zielarten sind
  beschnittene Enden (`pruneAttention`, `pruneFleetReports`), „der Zeiger hat seine Zeile überlebt"
  ist also ein erwarteter Zustand und keine Panne. **`audit-red` gehorcht seit seinem Schreiber
  derselben Regel** (die frühere Fassung „trägt immer `subject: null` und erzeugt KEINE
  `unknown`-Zeile" ist damit überholt): siehe den eigenen Absatz unten.
- **`ambient-land` — jemand anders hat eine Zeile DIESES Programs gelandet** (ACP-17). Der Eintrag
  entsteht ausschließlich, wenn ein Land die Integrationsbranch bewegt hat, das mit einem
  Owner-Token **nicht vom Board** (`bearer`/`?token=`) an der Self-Land-Tür des Programs vorbeigefahren
  ist — also genau der Fall vom 2026-09-08 04:56, in dem beurteilte und unbeurteilte Arbeit drei
  Sekunden auseinander lagen und nichts sagte, welche es war. `ref` ist eine **Adresse**,
  `"<gelandete-sha> <repo-toplevel>"` — beide Haelften, weil ein Program KEINEN dauerhaften
  Repo-Zeiger traegt (`founding` ist ein Crash-Marker fuer einen Uebergang und fehlt auf jedem
  gesetzten Program), eine Sha allein also ein Zeiger waere, dem die Leseseite nicht folgen kann.
  Es bleibt eine Adresse und keine Kopie: vom Inhalt der Note wandert nichts in den Eintrag.
  `subject` ist `{sha, note, door}`, wobei `note` die Server-geschriebene Land-Note an diesem Commit
  ist (`git log --notes=fleet/land`). Die Frage, die die MAIN wirklich hat, steht in
  `note.actor.bypassed`:
  - `program` · `task` · `main` — welche Bindung übergangen wurde, und welchen Slot sie nannte.
  - `report` — der **an der Tür gemessene** Stand des Reports dieser Arbeit: `accepted` (die MAIN
    hatte bereits geurteilt — der harmlose Fall), `undecided` (ein Report lag, kein Urteil stand),
    `none` (überhaupt kein Report zu dieser Arbeit), `rejected` (nur über das ausdrückliche,
    auditierte `overrideRejectedReport` erreichbar). Gemessen an der Tür, nicht später neu
    abgeleitet: „war das beurteilt, als jemand anders es landete" ist eine Frage über den Moment.
  - **Abwesenheit ist nie Beweis:** `pruneFleetReports` schneidet entschiedene Zeilen ab, `report`
    ist also ein Stand über die Zeilen, die der Server noch hielt — nie eine Aussage über alles je
    Eingereichte.
  Die Route **verweigert nichts**: der Owner-Pfad bleibt der ausdrückliche Notweg, und der Eintrag
  ist die Sichtbarkeit, die ihm bisher fehlte. Lässt sich die Note nicht lesen (der Note-Schreiber
  ist best-effort), trägt `unknown` die eigene Zeile dafür (`… whose land note is not readable in
  <repo>`) — der Zeiger auf ein Land, das stattfand, hängt nie an einem best-effort-Schreiben.
  Fehlt die Repo-Haelfte ganz, sagt die `unknown`-Zeile genau das (`… without a repo to read its
  land note from`) statt in ein fremdes Object-Database zu greifen und „nicht lesbar" zu melden.
- **`audit-red` — ein rotes Post-Land-Audit über eine Landung DIESES Programs.** `ref` ist der
  Zeilenschlüssel der Audit-Zeile (`at`, als String). Die Zuordnung läuft über das
  Outcome-Ledger und über **drei** Felder zusammen — `repo` UND `branch` UND `mainAfter`
  (`server.ts#programsForAuditRow`): ein Branch-Name wird wiederverwendet, ein Tip nicht, und ein
  Join auf den Branch allein zöge das ältere Land desselben Namens in ein fremdes Program. Ein Cover
  ohne Treffer bleibt **programlos** und wird nie dem nächstbesten Program zugeschlagen.
  `subject` ist die aufgelöste Audit-Zeile: `{at, mainSha, result, exitCode, covers[], proportional,
  checks, ranIsLowerBound, displayedRan, fails[], remote, tail, adjudicated, door}` — dieselbe
  Ableitung, aus der auch der Pane-Ping rendert (`server.ts#auditSubjectOf`), damit beide Leser
  nicht auseinanderlaufen können. `adjudicated` ist `null`, solange niemand hingesehen hat, sonst
  `{at, verdict, by, note?}`. `door` sagt die Grenze laut: **die Adjudikation bleibt beim Owner**
  (`POST /api/post-land-audits/adjudicate`) — die MAIN liest, und wenn eine Entscheidung fällig ist,
  stellt sie eine Attention. Das Ledger ist ein rotierender Trail, also gibt es hier zwei
  verschiedene `unknown`-Sätze statt eines: `… which is no longer on the trail (retention)` (die
  Zeile ist weg) und `… whose ledger line is not readable as an audit row` (die Zeile steht da und
  ist unlesbar). Ein `ref`, der gar kein Zeilenschlüssel ist, sagt genau das.
- **`owner-input` — was der Owner DIREKT in die Pane einer Lane dieses Programs getippt hat** (Notiz
  e31dd0ed: 13 solche Eingaben in Pane 26 erreichten weder MAIN noch Nachfolge). Quelle ist der
  Prompt-Harvester (`server.ts#tickHarvest`), der das Transcript der Lane liest; er übergibt jede
  Zeile an `server.ts#recordOwnerLaneInput`, die die Worte des Owners sind: **kein** vom Harness
  eingespielter Turn (`TEntry.meta`: Task-Notification, Esc-Marke), **keine** Claude-Code-Hülle
  (`<bash-stdout>` u. ä.) und **kein** Fleet-Text — jede Fleet-Zustellung und jeder Fleet-Composer-Rest,
  den `sendText` abschickt, beginnt mit `[fleet` (`[fleet-zustellung · …`, ältere `[fleet …]`-Köpfe),
  derselbe Test, mit dem die Slot-Historie `fleet` von `owner` trennt. Auch eine Board-Sendung des
  Owners zählt darum nicht: `POST /send` setzt den Kopf `[fleet-zustellung · Owner-Credential …]`, mit
  dem auch jede MAIN sendet. Der Harvester läuft nur für Claude-Panes mit gepinnter Session
  (`FLEET_CMD` = claude). Der **Text** steht in einem eigenen Ledger (`streams/owner-inputs.jsonl`,
  0600), `ref` ist dessen Zeilen-id; Zugangsdaten und Tokens werden VOR dem Schreiben geschwärzt
  (`[redacted]`, `server.ts#exportRedactor` ohne Pfad-Umschreibung — Host und Home bleiben, wie der
  Owner sie schrieb). `subject` ist `{slot, openedAt, sessionId, at, branch, text}`: wer es bekam,
  wann es getippt wurde, auf welchem Lane-Branch, wörtlich. Ein Zeiger auf eine Zeile, die die
  Rotation des Ledgers verdrängt hat, steht in `unknown` (`… names an owner input no longer on the
  ledger (retention)`). Geschrieben wird nur für eine Lane mit Program; der Inbox-Zeiger nur, solange
  das Program `active` ist (dieselbe Bedingung wie beim Fleet-Report). Eine Lane ohne Program schreibt
  nichts. **Dieselben Zeilen trägt der Nachfolge-Brief der Lane** (`server.ts#succeedLane`, Block
  „WAS DER OWNER DIREKT IN DIE PANE DIESER LANE GETIPPT HAT"): alle Eingaben dieses Worktrees und
  Branches über alle Vorgängerinnen, wörtlich, älteste zuerst; über 8000 Zeichen bleiben die ÄLTESTEN
  ganzen Einträge draußen, und eine Zeile nennt ihre Zahl. Ohne Eingaben fehlt der Block, der Brief
  bleibt bytegleich. Der allgemeine Inbox-Hinweis (60-s-Tick) zählt `owner-input` mit.
- **`compaction` — Claude hat den Kontext einer Lane dieses Programs oder seiner MAIN kompaktiert**
  (seit 2026-10-11, Owner 10.10.). Quelle ist derselbe Harvester: die Zeile
  `{"type":"system","subtype":"compact_boundary","compactMetadata":{trigger, preTokens, postTokens, …}}`,
  die Claude Code bei jeder Kompaktierung schreibt (`server.ts#noteCompaction`). Sie landet an drei
  Stellen: an der Belegung (`Slot.compaction`, in `GET /api/sessions` als `compaction {at, trigger,
  preTokens, postTokens, idle}`, fehlt ohne Kompaktierung), als Zeile im Ledger `streams/compactions.jsonl`
  und als Inbox-Zeiger — für eine Lane an ihr aktives Program, für eine gebundene MAIN an jedes ihrer
  Programs. `subject` ist `{slot, openedAt, sessionId, role, at, trigger, preTokens, postTokens, idle}`;
  `idle` heißt, Claude hat daneben „Compacted while idle, before the prompt cache expired" geschrieben.
  Die Fortsetzungs-Zusammenfassung (`isCompactSummary:true`, „This session is being continued from a
  previous conversation …") ist weder Prompt-Historie noch `owner-input`. Der Füllstand liest nach einer
  Kompaktierung `postTokens`, bis ein echter Modellaufruf folgt (`server.ts#readClaudeTail`). Eine
  Kompaktierung ist keine Lese-Quittung: die Session hält eine Zusammenfassung, gelesen hat sie nichts.
- **Und `audit-red` tippt NIE in eine Pane** (`server.ts#nudgeableUnread`). Das ist der Zweck des
  Kinds: ein rotes Audit hört auf, ein Paste zu sein, und die gebundene MAIN findet es beim nächsten
  `GET /api/self/inbox`. Der Inbox-Nudge zählt darum nur die übrigen Kinds und **sagt es in seinem
  Text**, wenn er ein ungelesenes `audit-red` auslässt — die Zahl in der Pane ist nie als Inbox-Summe
  zu lesen. Der generische Audit-Ping behält genau die Covers, die KEIN aktives Program besitzt;
  vollständig adressiert wird er zu `ping.status: "program-inbox"` (nicht `delivered` — es wurde
  nichts getippt), teilweise adressiert feuert er weiter und nennt die Hälfte, die schon einen Leser
  hat.
- **Schneller Rückweg für `attention-answer` und `fleet-report`:** Ein ungelesener Zeiger an eine
  lebende Program-MAIN bekommt über `inbox-nudge` einen einzeiligen Hinweis mit seiner Eintrags-id.
  Der 5-s-Tick nutzt das 3-s-Leerlauf-Tor der Report-Entscheidung, prüft Kill-Switch und lebenden
  Agenten und sendet mit Klasse `sofort`, unabhängig von Bündelzeit und der 10-min-Abkühlzeit des
  allgemeinen Inbox-Hinweises. Die Send-Audit-Zeile mit `inboxId` verhindert einen zweiten
  Hinweis nach einem Neustart. Ein vor dem Paste gelesener Eintrag wird nicht mehr gemeldet.
  Andere Inbox-Arten behalten den allgemeinen 60-s-Tick mit 300-s-Leerlauf und Abkühlzeit.
- **Schreiber:** Eine Owner-Antwort über `POST /api/attention/:id/answer` schreibt genau einen
  `attention-answer`-Zeiger zusammen mit dem `answered`-Status. **Und seit 2026-09-12 schreibt
  `POST /api/tasks/:id/criterion-confirm` denselben Zeiger für jede Zeile, die genau um diesen Akt
  gebeten hat** — siehe den eigenen Absatz unten. Einen `audit-red`-Zeiger schreibt
  **jede der beiden Audit-Senken** (der lokale Lauf und das Helfer-Ergebnis), je aktivem Program
  genau EINEN pro Audit-Zeile — ein zweiter Aufruf für dieselbe Zeile schreibt nichts. Ein Program,
  das nicht mehr `active` ist, ist kein Leser: seine Covers bleiben unadressiert und behalten den
  Ping, statt still zu verschwinden.
- **Der zweite Schreiber: `POST /api/tasks/:id/criterion-confirm`** (Owner-Route, `server.ts#answerAttentionsForCriterion`).
  Der Owner-Confirm eines Done-Kriteriums beantwortet jede Attention-Zeile, die um genau ihn gebeten
  hat — Status `answered`, `answer.by: "owner"`, ein `attention-answer`-Zeiger je Zeile, alles im
  SELBEN State-Cut wie das Kriterium. Die Antwort nennt `attentionAnswered: [<ids>]`, und die
  Audit-Zeilen tragen `via=criterion-confirm`. **Der Anlass ist gemessen:** Attention `1050d69f`
  (kind `decision`, 2026-09-11 21:23) verlangte wörtlich `POST /api/tasks/c62aa3e9/criterion-confirm`;
  der Confirm kam am 2026-09-12 06:10, die Zeile blieb bis 11:03 `open` und wurde von Hand
  beantwortet — fünf Stunden, in denen das Board dem Owner eine Entscheidung zeigte, die entschieden
  war. Der Join ist `provenance.taskId` und **nur** er; eine Zeile ohne ihn sagt UNKNOWN darüber,
  zu welcher Task sie gehört, und wird nicht angefasst. Eine Zeile wird genau dann beantwortet, wenn
  ALLES davon gilt:
  - `status: "open"` (`answered`/`refused` sind Quittungen; `send-uncertain` trägt Text, der schon in
    der Pane des Requesters stehen kann — dieselbe Grenze, die `answerAttention` für beide
    Prinzipale zieht) **und** `kind: "decision"`,
  - `provenance.taskId === <task>`,
  - **und** entweder der Text nennt `criterion-confirm` (case-insensitive) **oder** der Requester
    sitzt auf dem Slot der Task (`Task.slot`) — zwei Arme derselben Frage, keiner davon „jede
    Entscheidung dieser Task".
  - Das Program der Zeile ist `active`. Sonst bleibt die Zeile OFFEN und sichtbar, statt in
    niemandes Inbox geschlossen zu werden — wörtlich `answerAttention`s eigene Begründung.
  Ein Confirm ohne passende Zeile ändert nichts (`attentionAnswered: []`), und der zweite Confirm
  ist die alte 409 (`criterion already confirmed`) und schreibt darum nichts nach. Der Confirm
  bleibt im Übrigen, was er war: er entlässt zusätzlich ein `awaiting: "owner"` am Slot der Task.
- **Die öffnende Hälfte: `POST /api/self/criterion`** (Lane-Route, `server.ts#openCriterionAttention`).
  Ein erfolgreiches Ablegen (neu oder ersetzend) hält im selben State-Cut GENAU EINE offene
  Owner-Attention je Task: `kind` = `decision`, `provenance.taskId` = die Gründungs-Task, Requester =
  der Lane-Slot, Text nennt `POST /api/tasks/<id>/criterion-confirm` und die erste Zeile des
  Kriteriums. Ein erneutes Ablegen schreibt den Text DIESER Zeile neu (gefunden über Slot + taskId,
  der Requester wird auf den aktuellen Occupant gezogen) statt eine zweite anzulegen; die Antwort
  trägt `attention: {id, existing}`. Der Confirm schließt sie über den Absatz oben (beide Arme
  greifen). Ein Ablegen auf ein bestätigtes Kriterium bleibt die 409 und öffnet nichts. **Ohne aktives
  Program keine Zeile** — eine Attention braucht `programId` und eine Inbox für die Antwort; die
  Antwort sagt dann `attention: {id: null, why}`. Die Lane selbst darf weiterhin keine Attention
  heben (409); diese Zeile hebt der Server. **Anlass:** Task `b28b9d89` legte am 2026-09-15 um 11:46,
  12:13 und 13:04 je ein Kriterium ab, das nur als `criterion_proposed`-Audit existierte; der Report
  ging needs-main an eine Program-MAIN, die nicht bestätigen darf, der Owner bestätigte erst 15:21
  nach einer Meldung der Orchestratorin — die Lane hielt so lange die Queue (0 von 53 Wellen startbar).
- **Die DONE-Teile `parts` (A2, T4):** Beide Türen nehmen optional `parts: [{text, check?:
  {cmd, expectExit}}]` an (server.ts#criterionPartsFromBody — je Teil ein Text, optional ein
  Check mit POSIX-Exit-Code 0..255; Deckel 12 Teile, cmd 2000 Zeichen). Der Confirm SCHREIBT sie
  wie den Text: ein Confirm MIT `parts` ersetzt den Entwurf, ein Confirm OHNE behält die
  vorgeschlagenen. Nur die Teile eines BESTÄTIGTEN Kriteriums werden je ausgeführt — der
  Vergleicher (unten) fragt `confirmedAt`, bevor er irgendetwas spawned; ein unbestätigter
  Entwurf führt nichts aus und nennt nichts im Ledger.
- **Eine Variante schlägt auf ihre GRUPPE vor** (E4-Naht, `server.ts#variantSourceOf`): die
  Gründungs-Task einer Varianten-Lane ist ihre Varianten-Zeile, aber das Kriterium landet auf der
  GRUPPEN-Zeile — die n Varianten teilen einen Arbeitsauftrag, also teilen sie ein Done-Kriterium,
  und der Owner bestätigt EINE Zeile. Für jede andere Lane ist `variantSourceOf` die Identität.
  Die Attention (öffnende Hälfte oben) nammt die Zeile, auf der das Kriterium liegt — ihr
  Confirm-Link nennt die Gruppe.
- **Der Vergleichs-Ledger `variant-compare.jsonl` (T4, 68a45516):** sobald jede Variante einer
  Gruppe terminal ist (done-looking nach `lane-signals.ts`, Report `failed`/`needs-main`, gekillt)
  oder `FLEET_VARIANT_WAIT_MS` (A5, Default 2 h) nach der ersten done-looking verstrich, schreibt
  der Server GENAU EINE Zeile — {group, variants[{taskId, branch, harness, model, effort,
  klasse:null, done:[{part, result: met|unmet|unmeasured, source: check|report}], gate:
  green|red|unknown|not-run, diff:{lines,files}}], winner, decidedAt: "done"|"gate"|"diff"|"order",
  judge:null}. Stufe 1 zählt nur `source:"check"` (eine Report-Behauptung steht als eigener
  Eintrag, wird nie gezählt), dann Land-Gate ohne Merge nur für Gleichstand (`unknown` gewinnt
  nie), dann kleinerer Diff, dann Variantenindex; Zeilenform und Stufenregel liegen rein in
  `variant-compare.ts`. Der Gewinner geht als `by:"comparator"` an `decideVariantGroup` (dritter
  Caller neben Owner-Brett und gebundener MAIN) — entschieden wird, NICHT gelandet (A6); ein
  Gewinner ohne lebendes Lane lässt die Gruppe unentschieden für den Owner, die Ledger-Zeile
  steht als Empfehlung. A2-Grenzen: Checks nur aus dem owner-bestätigten Kriterium der Gruppe,
  cwd = Variant-Worktree, Timeout (`FLEET_VARIANT_CHECK_TIMEOUT_MS`), und ein Env ohne JEDES
  `FLEET_*` — kein Owner-Token, kein Self-Token erreicht einen Kriterien-Check.
- **Antwort POST read:** `{ok: true, existing: false, entry}` beim ersten Mal, `{ok: true,
  existing: true, entry}` bei jedem weiteren. Die Quittung ist **kein Lock**: ein zweites Lesen
  überschreibt `readBy`/`readAt` nie, denn der erste Leser ist die Tatsache.
- **Deckel: 100 Einträge je Program** (`PROGRAM_INBOX_MAX`). Darüber fällt der **älteste GELESENE**
  Eintrag zuerst, erst dann der älteste ungelesene, und `dropped` zählt ihn — ein Zeiger, der
  abfiel, sagt es, statt zu verschwinden.
- **Ablehnungen** (immer 409, nie 401 — du hast das richtige Token, die Frage ist von dort nicht
  stellbar):
  - **Lane** (409): `a lane has no program inbox — a lane files its result, its MAIN reads the inbox`.
  - **nicht gebunden** (409): `not the current bound MAIN of an active program — attention is raised
    by a program's own main session`, bzw. ohne `?program=` bei mehreren Programs der Wahl-Satz —
    wörtlich die Sätze von `boundProgramForMain`, damit `nicht gebunden` und `wähle eines deiner
    Programs` zwei verschiedene Dinge bleiben.
  - **unbekannter Eintrag** (404): `unknown inbox entry`.
  - **fremdes Program** (409): `inbox entry belongs to another Program — this MAIN reads program <id>`
    (bei mehreren: `programs <ids>`).
- **Was der Loader mit einem alten `fleet.json` tut:** eine Program-Zeile **ohne** den Key lädt ohne
  ihn und bekommt **kein** Backfill (Abwesenheit heißt „es wurde nie ein Eintrag geschrieben"); eine
  Zeile **mit** unlesbarem Record lädt als ABSENT und wird gemeldet (`console.error` +
  Audit-Zeile `program_inbox_unreadable`) — nie feldweise repariert.
- **Zahlen ohne Pull:** `GET /api/self/program-execution` trägt je Program `status.inbox =
  {unread, oldestAt}` (ältester UNGELESENER Eintrag, `null` = nichts ungelesen).
- **Wo eine Owner-Antwort ist — `delivery` an jeder Attention-Zeile (seit 2026-09-14,
  `server.ts#attentionDelivery`).** `GET /api/self/attention` und die Owner-Liste `GET /api/attention`
  tragen je Zeile ein ABGELEITETES `delivery`, zur Lesezeit berechnet und nie gespeichert (in
  `fleet.json` steht es nicht). `answerAttention` tippt weiter nichts in eine Pane (I4, Owner-Entscheid
  (C) auf Attention `90a6ae45`); das Feld sagt nur, was die zwei vorhandenen Fakten beweisen:
  - `null` — die Zeile ist nicht `answered` (offen, `send-uncertain`, refused): es gibt keine Antwort,
    deren Verbleib man fragen könnte.
  - `{state: "read", entryId, since, readAt, readBy}` — der `attention-answer`-Zeiger trägt seine
    Quittung (`POST /api/self/inbox/:id/read`). Das ist der einzige Zustand, der „hat es" heißt.
  - `{state: "unread", entryId, since, lastNudge}` — Zeiger ohne Quittung seit `since` (= `entry.at`).
    `lastNudge` ist der letzte Inbox-Nudge-VERSUCH an die live gebundene MAIN, der GENAU diesen Zeiger
    trug: `{outcome: "accepted", at}` · `{outcome: "unobserved", at, acceptance}` (getippt, Annahme
    nicht beobachtbar) · `{outcome: "not-accepted", at, failure, reason}` mit `failure` ∈
    `SendRefused|SendNotAccepted|send-failed` und dem Fehlertext (≤ 300 Zeichen) ·
    `{outcome: "unknown", why}`. Der Versuch lebt NUR im Serverprozess (`inboxNudgeTried`): nach einem
    Neustart, nach einer Succession, vor dem ersten Versuch oder wenn der letzte Versuch diesen Zeiger
    nicht trug, heißt er `unknown` — nie „zugestellt". Ein Gate, das den Nudge gar nicht erst senden
    lässt (Idle, Automation), ist kein Versuch und erscheint nicht.
  - `{state: "unknown", why}` — kein Zeiger nennt die Zeile (vom Deckel verdrängt, vor der
    Zeiger-Schiene beantwortet) oder die Program-Zeile fehlt. Das Fehlen eines Zeigers beweist nichts
    über die Pane.
  Anlass: 150 Inbox-Nudges scheiterten auf einer codex-MAIN („composer still holds 129 chars",
  `docs/messungen/2026-09-14-inbox-nudge-composer-h1-diskriminator.md`), während jede beantwortete
  Zeile nur `answered` las. Beweis: `e2e/attention.ts` §12 (a)–(d).



## clarifications — `GET /api/self/clarifications`, `POST /api/self/clarifications/:id/reply`

Die **Frage eines blockierten Workers an SEINE MAIN** und deren Antwort. Ist die MAIN eines Programs
nicht lebendig gebunden, erreicht die Rückfrage die einzige lebende Orchestratorin mit
`basis:"orchestrator"`; deren exakter Occupant kann antworten. Ohne sie bleibt die Rückfrage 409.
Fleet-Reports behalten ihre eigene B4-Regel und eskalieren hier nicht.
Sie ist die Gegenrichtung
zu `attention` (MAIN → Owner) und folgt derselben Regel `eine Kante je Rolle`: eine Lane fragt nie
den Owner, eine MAIN fragt nie eine fremde Lane. Transport ist der bestehende `FleetEvent`-Rail,
kein eigener Kanal.

```
curl -s -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) http://<fleet-host>:<port>/api/self/clarifications
curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"text":"<deine Antwort>"}' \
  http://<fleet-host>:<port>/api/self/clarifications/<id>/reply
```

- **Scope.** `GET` ist doppelt gebunden: es zeigt die Zeilen des exakten Worker-Occupants UND die
  des exakten Empfänger-Occupants (`clarificationsFor`). `POST .../reply` ist **Nicht-Lane**
  (Ausnahme `⚙ steward`): `a lane may not reply — lane-waits-on-lane is a coupling only MAIN may
  close`. Der Empfänger wird serverseitig aus dem Event abgeleitet; kein Body-Feld benennt ihn.
- **Body:** ausschließlich `text` (nicht leer, höchstens `MAX_CLARIFICATION_ANSWER` Zeichen).
- **Was die Antwort NICHT ist: ein Statuswechsel.** `replyClarification` persistiert zuerst
  `send-uncertain` mit dem Antworttext und tippt erst danach in die Worker-Pane; `answered` wird
  ausschließlich nach einem erfolgreichen `sendText` gestempelt (gepinnt in `e2e/pins.ts`). Eine
  Wiederholung mit **identischem** Text ist erlaubt, mit abweichendem Text ist sie 409 — der
  ausstehende Text kann schon in der Pane stehen, und zwei verschiedene Antworten wären die zweite
  Hälfte eines Widerspruchs, den niemand sieht.
- Ist der Sendestatus `send-uncertain` und der Worker-Occupant noch exakt lebendig, zeigt die
  gebundene Program-MAIN die Rückfrage zusätzlich unter `GET /api/self/program-execution` mit Alter,
  Worker-Slot und dem Retrypfad für identischen Text. Die Projektion sendet nichts; nur ein
  erfolgreicher identischer Aufruf der bestehenden Reply-Tür löst die Zeile auf.
- **Standard-Program-MAIN-Nachfolge:** Offene Fragen einer lebenden Program-Lane gehen beim Bindungsschnitt an die Nachfolgerin über. Ihr GET listet die Frage, ihr Reply bleibt derselbe Antwortpfad; der Audit nennt `clarification_rebound`. Eine nicht übertragbare Frage wird mit ID und Grund in `program.handover.lost` festgehalten und der Lane in ihrer Pane abgelehnt. Owner-Kill überträgt keine Frage.
- **Refusals, die kein Fehler deiner Seite sind:** 404 `unknown clarification request` · 409
  `clarification belongs to another or replaced MAIN session` (recycelter Occupant) · 409
  `worker occupant ended or was replaced` (die Zeile wird dabei refused) · 409
  `worker reply delivery blocked by <gate>`.
- **Warum die Tür im Gründungsbrief steht (seit 2026-09-17).** `server.ts#RAIL_TAIL` nannte sie
  nicht, also lernte eine frisch gegründete MAIN nie, dass eine ankommende Zeile eine FRAGE sein
  kann statt eines Reports — und eine unbeantwortete Frage ist eine stehende Lane. Schnitt S4 aus
  `docs/messungen/2026-09-14-rollen-briefe-synthese.md` §2b.


## messages — `GET /api/self/messages`, `POST /api/self/messages`, `POST /api/self/messages/:id/read`

Alte Nachrichten mit `role:supervisor` behalten ihre historischen Absender, Empfänger, IDs,
Reply-Kanten und Lesestatus. Der bestehende Eskalationsresolver macht sie für die Orchestratorin
sichtbar; ohne eindeutige Orchestratorin nennt er die Owner-Eskalation. Neue Supervisor-Adressen
werden abgelehnt. Das alte Supervisor-Bindungsfeld in `fleet.json` wird ignoriert.


Die **adressierte Nachricht zwischen Prinzipalen** und ihre Antwort — die andere Hälfte dessen, was
`inbox` nicht kann. Ein Inbox-Eintrag ist ein ZEIGER, der EINEM Program gehört, keinen Absender
nennt und keinen Rumpf trägt; eine Nachricht hat zwei Enden, einen Text und eine Antwortkante.
Darum ein **eigener Record**, kein Feld an `Program.inbox` (der Pin `RULE_INBOX` §I1 hält den
Eintrag ausdrücklich empfängerlos).

**Program- und Rollenadressen folgen der Bindung; Occupant-Adressen folgen der eigenen Linie.**

- `{kind:"program",id}` und `{kind:"role",role}` bleiben über einen Halterwechsel lesbar.
- `{kind:"session",slot,openedAt}` und `{kind:"lane",slot,openedAt}` gehören dieser Occupation
  und ihren Nachfolgerinnen auf demselben Slot (Mangel 79, 15.10.: Was eine Session oder der Owner
  an eine Session schickt, liest auch ihre Nachfolgerin). Die Nachfolgerin erbt Eingang und Ausgang:
  - eine Session über die Nachfolge (`POST /api/self/succeed`), also jede Vorgängerin, die ein
    Linien-Record mit ihrer eigenen `lineageId` nennt. Der Record hält je Linie die letzten fünf
    Übergaben; was an eine ältere Besetzung ging, erreicht die Nachfolgerin nicht mehr;
  - eine Lane über die Stabübergabe, also jede Vorgängerin aus ihren `laneSeats`.
- Ein Recycle (neue Belegung ohne diese Linie) erbt weder Eingang noch Ausgang.
- Die Quittung nennt weiterhin `{slot, openedAt, sessionId}` des ersten Lesers, also bei einer
  geerbten Nachricht die Nachfolgerin.

```
curl -s -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) http://<fleet-host>:<port>/api/self/messages

curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"to":{"kind":"program","id":"<24-hex>"},"payload":{"kind":"text","text":"…"},
       "idempotencyKey":"<frei gewählt>","replyTo":null}' \
  http://<fleet-host>:<port>/api/self/messages

curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  http://<fleet-host>:<port>/api/self/messages/<message-id>/read
```

- **Absender (`server.ts#messageSenderFor`):** Absender ist, wer die Session IST — aus der Bindung
  abgeleitet, nie aus dem Body. Eine gebundene Program-MAIN sendet als `{kind:"program",id}`; bindet
  sie mehrere Programs, WÄHLT das Body-Feld `programId` unter ihren eigenen (ohne Wahl 409, eine Wahl
  durch eine Nicht-MAIN 409). Gelesen wird an alle eigenen Program-Adressen.
  Die einzige lebende Session mit Orchestratorin-Label sendet als
  `{kind:"role",role:"orchestrator"}`; das Label gewährt keine weiteren Rechte.
  Eine ungebundene Nicht-Lane-Nicht-Steward-Session sendet als
  `{kind:"session",slot,openedAt}` ausschließlich an `role:"orchestrator"` oder an ihr
  Branch-Gegenüber (unten, sonst 409).
  Die Lane sendet weiterhin nie (409 mit dem bisherigen Satz); der Steward wird mit eigenem
  Satz abgelehnt. Eine MAIN ohne Wahl unter mehreren Programs oder eine mehrdeutige
  Orchestratorin-Bindung wird nicht zur ungebundenen Session.
- **Adress-Union, geschlossen (`server/types.ts#MessageAddress`, `#loadMessageAddress`):**
  `{kind:"program",id}` | `{kind:"role",role}` | `{kind:"session",slot,openedAt}` |
  `{kind:"lane",slot,openedAt}`. Occupant-Adressen enthalten genau diese drei Felder, einen
  gültigen Slot und positives endliches `openedAt`; kaputte Einträge werden benannt abgelehnt.
  Für Rollen gilt
  `role ∈ {orchestrator, controller, owner}`. `owner` ist ausschließlich Absender;
  als Ziel wird es mit benannter **409** abgelehnt. Auch der Record-Loader lehnt `to: owner` ab.
- **`role:"controller"` ist BENANNT, aber nicht auflösbar** — 409, und **nichts wird gespeichert**.
  Der Controller ist Scope und hält keine Bindung (`docs/controller.md`). Wer ihn heute erreichen
  will, adressiert **das Program, dessen MAIN er ist**, als `{kind:"program",id}`. Die Rolle steht
  trotzdem in der Union: so ist die Sackgasse dokumentiert statt erfunden, und eine spätere
  owner-promovierte Controller-Bindung ist eine Änderung am AUFLÖSER, keine Migration am Record.
- **Program-MAIN → eigene Lane (`server.ts#sendMessageFor`):** Nur ein Program-Absender darf
  eine lebende Lane mit exakt passendem `slot` und `openedAt` adressieren. Ihre Task-/Origin-Zeile
  und die Lane müssen demselben Program gehören. Fremdes Program, fehlende Zuordnung oder
  ersetzter Occupant: benannte 409, kein neuer Record.
- **Orchestratorin → Session:** Als Antwort mit `replyTo` auf die Nachricht genau dieser Session,
  und frei an jeden Claude-Sitz ohne stehende Rolle (nächster Punkt). Andere Absender oder eine
  andere Session-Adresse: 409.
- **Der Slot der Orchestratorin (`server.ts#orchestratorSlotFallback`, W1):** Eine Session-Adresse an den Slot, in dem die
  Orchestratorin sitzt, bleibt eine Session-Adresse, wo eine Regel sie durchlässt (sie hat den Sitz geöffnet, eine Kante, ein Paar).
  Wo das Postfach sie ablehnen würde, wird sie ihre Rollenadresse `{kind:"role",role:"orchestrator"}`. So erreicht
  `ctl.sh send --seat <slot>` sie von jedem Sitz, und die Zeile „slot N: the Orchestrator“ unter „Arbeitet mit“ stimmt.
- **Anthropic-Sitze (`server.ts#anthropicSitzPaar`, Owner 30.10.: ohne Zaun):** Zwei Sitze ohne stehende Rolle (keine Lane, keine MAIN, nicht die Orchestratorin, nicht
  der Steward), die beide Anthropic sind (`server/datengrenze.ts#istAnthropic`), schreiben sich über
  `{kind:"session",slot}` ohne Kante und ohne Ablauf; die Orchestratorin schreibt jedem solchen Sitz
  ohne `replyTo`. Steht ein pi- oder Codex-Sitz an einem Ende, gelten die alten Regeln (Gegenüber,
  Kante, Paar eines Ordner-Sitzes). Kanten bleiben, was sie waren. Die Datengrenze gilt weiter: eine
  Nachricht mit `personal:true` erreicht keinen Sitz, der nicht Anthropic ist (409).
- **Branch-Paar (Neuaufbau K13, `server.ts#branchPeers`):** Zwei Sessions ohne Rolle schreiben sich,
  wenn die eine einen Branch über die Tür geöffnet hat und die andere gerade in dessen Worktree sitzt.
  - **Öffner** ist, wer `POST /api/branches/open` mit dem Owner-Bearer **und** dem eigenen
    `x-fleet-self-token` ruft; `ctl.sh` schickt beide Header.
  - Gespeichert wird der Sitz, also Slot und Ordner (`server/branches.ts#BranchRecord.opener`). Eine
    Nachfolge behält beides und bleibt Öffner.
  - Besetzt eine Session den Slot neu, die in einem anderen Ordner sitzt, ist sie nicht mehr Öffner.
  - Ein Öffnen ohne Self-Token (Board, Owner-Token allein) lässt einen früheren Öffner stehen.
  - **Ziel:** `{kind:"session",slot}` genügt. Ohne `openedAt` meint die Adresse die Session, die jetzt
    im Slot sitzt; gespeichert wird die volle Adresse.
  - Wer nicht im Paar steht, bekommt 409, und nichts wird gespeichert.
- **Lesegrenze (`server.ts#messageAddressesFor`, `#resolveMessageAddress`):** Eine ungebundene
  Session liest nur ihre Session-Adresse, eine Lane nur ihre Lane-Adresse, jeweils solange
  `slot` und `openedAt` passen, und dazu die Adressen ihrer Vorgängerinnen in derselben Linie
  (oben). Die Orchestratorin liest zuerst unter ihrer Rolle und dahinter unter ihrer Session-Adresse samt
  Linie: dort kommt an, was ein Sitz, den sie geöffnet hat, an `{kind:"session",slot}` schreibt. Sie sendet
  weiter unter der Rolle. Gesendet wird immer unter der eigenen, aktuellen Adresse. Die Zustellung setzt
  dieselbe aktuelle Leseberechtigung voraus:
  Wird eine Session in derselben Occupation zur gebundenen MAIN, hält sie während der Bindung keine Session-Adresse.
  Ein später gestorbener Empfänger oder eine nicht mehr gelesene Adresse bleibt im Record adressiert;
  `holder:null` und `note` sagen wörtlich, dass gespeichert, aber nicht zugestellt und nicht
  neu adressiert wird. Keine Eskalation dieser Occupant-Adressen.
- **Eine Nachricht verleiht NICHTS.** Sie ist Text an einen Prinzipal: keine Owner-, Release-,
  Land- oder Deploy-Berechtigung reist mit ihr, und keine Route liest sie als Anweisung.

**Antwort GET:** `{addresses, unread, droppedFleetWide, entries: [{id, from, to, at, payload,
idempotencyKey, replyTo, readBy, readAt, delivery?}], unknown: [], history: []}`, **neueste zuerst**. `delivery`
steht nur am Eintrag, solange er nicht zugestellt ist (siehe unten); fehlt der Schlüssel, ist kein
Hindernis bekannt — eine Ankunft behauptet nur `readBy`. `addresses` sind die
Adressen, die diese Session gerade hält — eine Session kann unter mehreren lesen. Die eigene steht
zuerst, dahinter die geerbten ihrer Linie.

**Du siehst BEIDE Enden deiner eigenen Fäden**, nicht nur den Eingang: eine Zeile ist dabei, wenn
`to` **oder** `from` eine deiner Adressen ist. Das ist keine Bequemlichkeit — eine Antwort nennt ihre
Frage in `replyTo`, und eine reine Eingangs-Sicht gäbe einem Nachfolger eine Id in die Hand, die er
nicht auflösen kann: die Frage seines Vorgängers wäre genau so verloren wie auf jeder Fläche, die
diese hier ersetzt. Beide Seiten bleiben **adress**-geschlüsselt. Ein recycelter Occupant erbt keine
Session-/Lane-Adresse; eine neu gebundene Program-MAIN liest weiterhin ihre Program-Adresse. `unread` zählt **nur den Eingang** — eine selbst gesendete Zeile ist keine
Neuigkeit, und sie mitzuzählen ließe eine untätige MAIN aussehen, als schulde sie ihrer eigenen
Frage eine Antwort. `droppedFleetWide`
heißt so, wie es heißt: der Deckel liegt auf dem GANZEN Record, die Zahl ist also nicht „so viele
DEINER Nachrichten fielen ab"; ist sie > 0, sagt eine `history`-Zeile, dass die Liste nicht die ganze Geschichte ist.
`unknown` trägt eine Zeile nur, wenn die Zahl `unread` Post verfehlen kann: wenn eine Zeile UNGELESEN den Ring verließ, während
ihr Empfänger noch lebte (`messagesDroppedUnread`, neben dem Record gespeichert, damit ein älterer Server den Record weiter liest).
Fielen nur gelesene Zeilen oder Post an Empfänger, die es nicht mehr gibt, ist `unread` eine echte Zahl.

**Filter `?unread=1` (seit 2026-10-10, `server.ts#messageViewFor`):** `GET /api/self/messages?unread=1`
liefert in `entries` nur den **ungelesenen Eingang** — genau die Zeilen, deren Ids
`GET /api/self` → `position.waitingOnMe` als `kind:"message"` nennt. Form und Schlüsselreihenfolge
bleiben; `addresses`, `unread`, `droppedFleetWide` und `unknown` sind dieselben wie ohne Filter. Jeder
andere Wert als `1` ist eine 400 mit Satz. **Ohne den Parameter ist die Antwort byte-gleich mit der
vor dem Filter.** Anlass: die Orchestratorin las am 2026-10-09 für 4 ungelesene Payloads (3 156 B)
die ganze Sicht, 102 Zeilen und 136 427 B (`docs/messungen/2026-10-09-rollen-kontext-inventar.md`
Anhang A §0 Befund 5). `./state.sh --brief` nennt diesen Weg in der Gruppe `waiting` und in
`own-messages`; aus einer Pane: `./ctl.sh get '/api/self/messages?unread=1'`.

**Quittieren beim Lesen (`?unread=1&read=1`, `server.ts#messageViewFor`):** `GET
/api/self/messages?unread=1&read=1` liefert denselben ungelesenen Eingang und stempelt **genau diese
gelieferten Zeilen** mit derselben Quittung wie `POST /api/self/messages/:id/read` (`readBy`,
`readAt`, Audit-Zeile `message_read`, Zustand gespeichert), während ohne `read=1` der Abruf
unverändert nichts stempelt, `read=1` ohne `unread=1` und jeder andere `read`-Wert als `1` eine 400
mit Satz sind und ausgehende eigene Zeilen nie quittiert werden.

**Die Orchestratorin und die zwei Program-Verben von `ctl.sh`.** Sie hält keine Program-Bindung,
darum antworten ihr `/api/self/inbox` und `/api/self/tasks` 409 (`mainUnboundError`). `./ctl.sh inbox`
und `./ctl.sh file` fragen nach genau dieser Verweigerung `GET /api/self` → `position.role`; ist es
`orchestrator`, nennen sie statt des 409 in einem Satz die Tür, die trägt: `inbox` diese gefilterte
Nachrichten-Sicht, `file` die Owner-Tür `POST /api/tasks` als `FLEET_SELF_TOKEN= ./ctl.sh file
<cardjson>` (Owner-Credential aus `fleet.json` des Haupt-Checkouts). Das Verb wechselt das Credential
nicht selbst. Lane und gebundene MAIN erreichen diesen Zweig nie: ihre Verweigerungen tragen andere
Sätze, ihre Ausgabe ist unverändert.

**Antworten auf eine Adresse:**

| Fall | Antwort | Gespeichert? |
|---|---|---|
| Fremde/unzugeordnete Lane oder falsches Lane-`openedAt` beim Senden | 409, benannt | **nein** |
| Session-Antwort an einen nicht mehr lebenden Occupant | 200 mit `holder:null`, `note`, `escalatedTo:null` | **ja**, ohne Zustellung oder neue Adresse |
| Unbekannte Program-Id · `role:"controller"` | 409, benannt | **nein** |
| Gültige Adresse ohne lebenden Halter (Program) | 200 mit `note`, `escalatedTo:"orchestrator"`, `holder` = Orchestratorin; ohne genau eine lebende Orchestratorin `escalatedTo:"owner"`, `holder:null` und Owner-Inbox-Zeile | **ja**, unter der ursprünglichen Adresse — der nächste Halter liest sie weiter |
| `role:"orchestrator"` ohne genau eine lebende Orchestratorin | 200 mit `escalatedTo:"owner"`, `holder:null` und Owner-Inbox-Zeile | **ja**, unter der ursprünglichen Adresse |
| Gültige Adresse mit lebendem Halter | 200, `holder:{slot,openedAt}` | ja |
| Gültige Adresse mit lebendem Halter, dessen Pane jetzt nichts annimmt | 200, `holder:{slot,openedAt}` **und `delivery`** mit `state:"not-delivered"`, `gate`, `tor`, `slot`, `at`, `reason` | ja, ungelesen; der Takt bietet sie weiter an |

`programStatusView` zeigt daneben `messages:{unread,oldestAt}` für ungelesene Nachrichten an die
Program-Adresse. Der Standard-Nachfolgebrief nennt diese Nachrichten mit `GET /api/self/messages`;
sie werden nicht als Handover-Obligations gespeichert.

Der Nachrichten-Tick prüft Zustellbarkeit, Leerlauf und Ruhezeit und schreibt beim nächsten
zustellbaren Aktivwerden einen `[fleet message]`-Hinweis über `inbox-nudge`. Für eine Lane und für eine
Nachricht des Branch-Paars (Session an Session, K13) ist das Direktverkehr: nach
`REPORT_DECISION_IDLE_MS` (3 s) Ruhe, an genau diesen Slot, ohne Viertelstunden-Bündel, Ruhezeit oder
Abstand zwischen zwei Hinweisen. Jeder andere Hinweis an eine Session wartet im Bündel. Ein unveränderter
Satz ungelesener IDs erhält in derselben Session keinen zweiten Hinweis; ein später gebundener
Halter kann die gespeicherte Nachricht und den Hinweis erhalten. Das Senden selbst tippt nichts
in die Pane. Derselbe Tick liefert auch den Hinweis für Session- und Lane-Adressen; alive-,
busy- und draft-Gates sowie die Occupant-Prüfung vor dem Einfügen bleiben wirksam.

**Die nicht zugestellte Nachricht sagt warum (`server.ts#sendMessageFor`, `server/postfach-befund.ts`).**
Owner 28.10.: Eine Nachricht an einen Sitz, der sie nicht annehmen kann, ging bis dahin STILL
verloren, und der Absender hielt sie für zugestellt; dieser Fehler soll sichtbar werden. Am 28.10. nach dem
Neustart geschahen genau das: drei Antworten `{ok:true}`, keine Zeile in einer Pane, niemand erfuhr
davon. Darum stellt die Sendetür jetzt dieselbe Frage wie der Takt — `canDeliver` mit den Toren und
der Schwelle von `zustellePostfachDirekt` (kill-switch, alive, blocked-screen, idle; harness und
quiet-hours sind für Postfach-Post aus, weil eine Nachricht keine unbeaufsichtigte Arbeit ist) —
und **tippt weiterhin nichts**. Nimmt die Pane die Nachricht jetzt nicht an, trägt die Antwort
`delivery`:

```json
{"ok":true,"existing":false,"message":{…},
 "delivery":{"state":"not-delivered","gate":"not-alive","tor":"alive","slot":6,"at":1790000000000,
   "reason":"not delivered to slot 6 — no agent is running in its pane (gate not-alive, alive); the message stays unread in the Postfach and is typed as soon as that gate opens"},
 "holder":{"slot":6,"openedAt":1790000000000},
 "receiverFill":{"pct":31.2,"usedTokens":312000,"windowTokens":1000000},"note":null,"escalatedTo":null}
```

`receiverFill` ist der Füllstand des Sitzes, der die Nachricht hält (`null` ohne Halter oder ohne messbaren Füllstand, nie 0). Er steht auch in
der Antwort eines Replays (`existing: true`), dort der Stand, den der Halter jetzt hat. Bei Post an einen Sitz einer anderen Fleet (Fernpost)
ist er immer `null`: die Antwort der Nachbarin nennt den Halter und sonst nichts. Die Antwort kommt nach dem Senden. Wer vorher messen will,
liest `./ctl.sh ctx <slot>` oder `ctxPct` im Sitz von `GET /api/self/overview`; `./ctl.sh send --seat` und `--orchestrator` zeigen den Stand
in ihrer Zeile und in `--json` als `receiverFill`.

Ab 25 % und 100k Tokens trägt eine Nachricht von einem anderen Sitz im Kopf der Zustellung eine Zeile (`server/succession.ts#betweenOrdersLine`):
Übergabe schreiben, bevor du anfängst, mit der Tür (`$FLEET_SELF_URL`, Header `x-fleet-self-token`, Feld `intent`) und der Bitte, in `intent`
zu schreiben, was die Nachricht verlangt, nicht nur ihre Kennung. Höchstens einmal je Besatzer (Audit `between_orders_line`), und gebucht wird sie
nur, wenn sie im Feld des Sitzes blieb (ein zurückgerollter Paste zählt nicht). Wer sie bekam, bekommt den Hinweis an der Basis nicht zusätzlich;
am fälligen Schritt (Obergrenze, kühlender Cache) kommt er, und Fleets eigene Handlung dort bleibt. Die Zeile kommt nicht
bei einem Wort des Owners, nicht bei Fleets eigenen Notizen (ein Kantensatz, die Warte-Notiz), nicht zu einer Lane, einem MAIN, einem Sitz mit
eigener Schwelle oder der Wahl Compact und nicht, wenn der Hinweis für den Sitz aus ist.

Jeder Brief der Nachfolgerin gibt gleich unter dem Kopf die Tür: `$FLEET_SELF_URL` und den Header x-fleet-self-token, gesendet als `-H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)`, nie das Token selbst in einem Befehl; sein
erster Schritt liest `GET $FLEET_SELF_URL/api/self`. Er nennt außerdem Post, die sie sonst nicht fände, mit Absender, Zeit, Anfang des Textes und
der Tür, an der der ganze Text liegt (`GET $FLEET_SELF_URL/api/self/messages`, gelesene und ungelesene): (1) was die Vorgängerin nach ihrer stehenden
Übergabe gelesen oder in ihre Pane getippt bekam, ohne dass es quittiert wurde (die meisten Zustellungen sind unbeobachtet; das Ende der Besetzung
stempelt sie sonst als von ihr gelesen); (2) wo es keine stehende Übergabe gibt (`succeed` mit `intent` im Body), dasselbe für die letzten zehn Minuten; gibt es eine, bleibt sie der Bezug, auch wenn der Body einen eigenen `intent` nennt, denn die Worte des Bodys gelten für den Kanal, nicht für die Zeit. Ein `carry` ist kein Kanal: mit ihm bleibt die stehende Übergabe der Kanal und steht ganz im Brief, der carry als erster Schritt hinter seinen Schritten;
(3) was die Übergabe mit der Kennung nennt. Der Brief sagt, was er weiß: gelesen oder getippt, ob erledigt ist unbekannt, prüfe am Stand, bevor du
etwas wiederholst. Eine genannte Kennung hat immer eine Zeile; vom Übrigen zeigt er die fünf neuesten und sagt, wie viele er ausließ. Was zwischen
dem Lesen des Briefs und dem Ende der Vorgängerin in ihre Pane getippt wurde, bleibt ungelesen und kommt zur Nachfolgerin, auch wenn Fleet den Paste beobachtete (die Quittung wartet dann; bleibt die Vorgängerin stehen, weil die Besitzer-Tür vor dem Kill ablehnt, gilt sie sofort).

`gate` ist das Wort von `canDeliver` (`kill-switch`, `harness`, `not-alive`, `blocked-screen`,
`quiet-hours`, `busy`), `tor` das Owner-Wort (`alive`, `idle`, `quiet-hours`, `kill-switch`,
`harness`) — `blocked-screen` ist die Schwester von `not-alive` und heißt darum `alive`, `busy`
heißt `idle`. Beides steht im Satz. Die Nachricht bleibt **ungelesen im Record des Empfängers**
(nichts wird verworfen, nichts doppelt getippt; der Takt bietet sie weiter an) und derselbe Grund
steht am Eintrag (`message.delivery`) — `GET /api/self/messages`, `GET /api/messages` und das
Board zeigen ihn, dort als „not delivered · <tor>“ mit dem ganzen Satz im `title` und der Zahl im
Reiter (`postfachSummary`). Getippt der Takt sie, fällt die Sperre; eine Quittung (`readBy`) bleibt
der einzige Beweis einer Ankunft. Ein Ziel **ohne** Besatzer (Program, Rolle ohne Sitz) hat keine
Pane und damit kein Tor — dort sagt weiter der `note`, dass gespeichert und nicht zugestellt wurde.
Die Tore selbst sind unverändert: es wird nichts in eine tote Pane getippt und nichts an einen Sitz
gegeben, dessen Harness es nicht annehmen darf.
`ctl.sh send --orchestrator <textfile>` sendet über `POST /api/self/messages` mit
`FLEET_SELF_TOKEN`; die Owner-Credential wird dafür nicht gelesen.

`ctl.sh send --lane <slot> <textfile>` wählt ebenfalls den Self-Pfad, wenn `FLEET_SELF_TOKEN`
gesetzt ist und `GET /api/self/program-execution` die aufrufende Session als gebundene MAIN mit
diesem Slot in `lanes.rows` ausweist. `openedAt` kommt ausschließlich aus dieser Lane-Projektion;
gesendet wird an `{kind:"lane",slot,openedAt}` über `POST /api/self/messages`, ohne Owner-Bearer.
Ein 409 dieser Tür wird mit dem Serverfehler wörtlich ausgegeben und beendet den Befehl mit Exit 1.
Wenn die Bindung samt Lane nicht aus der Self-Projektion folgt, bleibt der bisherige Owner-Pfad
unverändert und liest `openedAt` aus `/api/sessions`.

Der mittlere Fall ist der Zweck der Übung, nicht ein Randfall: **eine Succession ist genau das
Fenster, in dem eine Adresse kurz unbesetzt ist.**

**Idempotenz — und ihre benannte Grenze.** `idempotencyKey` ist auf `(Absender, Key)` eindeutig:

- Gleicher Absender + Key + Empfänger + Payload + `replyTo` ⇒ `{ok:true, existing:true, message}`,
  es wird **nichts angehängt**. Der Record ist persistiert, das gilt also auch **über einen
  Neustart**. Die Prüfung läuft **vor** der Adressauflösung — ein Replay antwortet wie beim ersten
  Mal, auch wenn das Ziel-Program inzwischen zurückgezogen wurde.
- Gleicher Absender + Key, aber **abweichender** Empfänger, Payload oder `replyTo` ⇒ **409**. Ein
  Key benennt EINEN Vorgang; zwei Vorgänge unter einem Key hieße, einen davon still zu verlieren.
- **Die Grenze, ausdrücklich: das ist keine Exactly-once-Zusage.** Die Dedupe liest die LEBENDEN
  Einträge. Fällt eine Nachricht über den Deckel (`MESSAGES_MAX`, gelesene zuerst), kann derselbe
  Key **neu minten**. Zugesagt ist Idempotenz **innerhalb der Retention** — ein unbegrenzter
  Dedupe-Speicher wäre ein zweiter unbegrenzter Record hinter einem begrenzten. Dieselbe Grenze
  tragen die beiden vorhandenen Inbox-Produzenten (`server.ts#recordLand`,
  `server.ts#writeAuditInboxEntries`) aus demselben Grund.

**`replyTo` — die Antwortkante ist ein FELD, keine Konvention.** Zulässig ist nur die Id einer
Nachricht, die an **eine eigene Adresse** des Absenders gerichtet ist. Sonst: **409
`replyTo names no message addressed to this sender`** — **eine** Antwort für „gibt es nicht" und
für „gehört dir nicht". Das weicht **bewusst** von `POST /api/self/inbox/:id/read` ab, das
409-fremd und 404-unbekannt trennt: dort ist der Id-Raum das eigene Program und die zwei Antworten
schicken den Aufrufer an zwei verschiedene Orte, hier könnte jeder Prinzipal sonst auf die Existenz
von Verkehr zwischen zwei anderen prüfen. Nicht-Offenlegung schlägt Navigierbarkeit an dieser Tür.

**Quittung.** `POST /api/self/messages/:id/read` stempelt das Occupant-Tripel und ist **kein
Lock**: ein zweites Lesen antwortet `{ok:true, existing:true}` und schreibt **nichts** um — der
ERSTE Leser ist der Fakt. **Eine Quittung gehört dem EMPFÄNGER:** die eigene AUSGANGS-Zeile siehst
du zwar, quittieren kannst du sie nicht (**409 `this message was sent by this principal — a receipt
is the addressee's`**) — eine Quittung hält fest, wen die Nachricht erreicht hat, und der Absender,
der seine eigene quittiert, fälschte genau diesen Fakt. Sie wird hier **benannt** statt versteckt,
denn sie steht ohnehin in seiner eigenen Sicht. Eine Id, die es nicht gibt **oder** die weder an
noch von einer eigenen Adresse ist, bekommt dieselbe **404 `unknown message`** (siehe `replyTo`).

**Ablehnungen im Einzelnen**

| Situation | Code | Satz |
|---|---|---|
| Lane (kein Steward) | 409 | `a lane does not address principals — a lane files its result, and its MAIN speaks for the program` |
| Session an etwas anderes als die Orchestratorin, einen anderen Claude-Sitz oder ihr Branch-Gegenüber; Ziel Session, wo ein Ende kein Claude-Sitz ist, ohne Orchestratorin-Antwort, ohne Paar und ohne lebende Kante | 409 | `an unbound session may address only the Orchestrator, another Claude (Anthropic) seat without a standing role when it is one itself, or its branch counterpart (…); a session destination is otherwise only an Orchestrator reply` |
| … und das Paar hatte eine Kante, die vorbei ist | 409 | `your edge to slot <n> ended at <hh:mm> — ask the Orchestrator for a new one; ` + der Satz darüber |
| `{kind:"session",slot}` auf einen Slot ohne lebende Session | 400 | `to session slot <n> holds no live session — without openedAt the address names the session in that slot now` |
| Weder gebundene MAIN noch Orchestratorin | 409 | der Satz von `boundProgramForMain` |
| GET/read ohne jede Adresse | 409 | `not a principal with an address — this rail answers a bound Program-MAIN or the unique live Orchestrator` |
| Fremder Body-Schlüssel | 400 | `body reads only to, payload, idempotencyKey, replyTo, programId, personal — […] is not read: the SENDER is derived from this session's binding (programId only picks among its own programs) and can never be named in a body` |
| `personal` kein Boolean | 400 | `personal must be true or false` |
| `personal:true` an einen Sitz, der nicht Anthropic ist (Harness ≠ Claude oder Modell nicht im Register unter claude; Unbekanntes zählt als nicht Anthropic) | 409 | `personal message <key> is not delivered to a non-Anthropic seat: <harness>/<model>` — die Nachricht wird nicht geschrieben (server/datengrenze.ts) |
| `payload.kind` unbekannt | 400 | `payload kind must be one of text` |
| `payload.text` leer/über 10000 | 400 | `payload text must be a non-empty string of at most 10000 chars` |
| `idempotencyKey` leer/über 200 | 400 | `idempotencyKey must be a non-empty string of at most 200 chars` |
| Unbekannte Program-Id | 409 | `unknown program <id>` |
| `role:"controller"` | 409 | `role "controller" is named but not addressable: …` |
| Key erneut, anderer Inhalt | 409 | `idempotencyKey <key> was already used by this sender for a different message (<id>) — one key names one act` |
| `replyTo` unbekannt oder fremd | 409 | `replyTo names no message addressed to this sender` |
| `:id/read` auf die eigene AUSGANGS-Zeile | 409 | `this message was sent by this principal — a receipt is the addressee's` |
| `:id/read` unbekannt oder fremd | 404 | `unknown message` |

**Deckel:** `MESSAGES_MAX` = 200 Einträge auf dem GANZEN Record (gelesene fallen zuerst, `dropped`
zählt) · Text 10 000 Zeichen (`server/types.ts#MAX_MESSAGE_TEXT`: schützt den Speicher, den der Ring in `fleet.json`
wächst, nicht das Pane — ein Text über 32 KiB kommt als Zeiger-Zeile) · `idempotencyKey` 200 Zeichen.

**Payload-Union.** Heute genau ein Mitglied, `{kind:"text", text}`. Ein unbekannter `payload.kind`
wird mit benanntem Satz **abgelehnt**, der Record trägt `v:1`. **Was das beweist und was nicht:** es
hält die HEUTIGEN Textnachrichten stabil lesbar. Es beweist **nicht**, dass ein zweiter Payload-Typ
migrationsfrei landet — das könnte nur der zweite Typ selbst. Die Tür ist offen gelassen, mehr nicht.

**Was der Loader mit einem alten `fleet.json` tut:** ohne den Key lädt der Record **leer** und
bekommt kein Backfill. Ein **unlesbarer** Record lädt als LEER, meldet sich (`console.error` +
Audit-Zeile `messages_unreadable`) und hinterlässt eine **persistierte Narbe** (`messagesLost`), die
`GET /api/self/messages` als erste `unknown`-Zeile rendert — denn ein leerer Rail liest sich sonst
exakt wie einer, an den nie jemand geschrieben hat. Die erste Narbe gewinnt: ein späterer Boot
sieht keine kaputten Bytes mehr, und `at` nach vorn zu schieben würde den Verlust auf Nachrichten
umdatieren, die längst weg waren.

### Kanten — `GET /api/self/kanten`, `POST /api/self/kanten`, `DELETE /api/self/kanten/:id`

Eine **Kante** lässt zwei Sessions sich direkt schreiben, in beide Richtungen, bis zu einer Zeit
(`server/kanten.ts`, Tür `server.ts#kantenTuer`, Prüfung in `sendMessageFor`). Owner 25.10.: Eine Stunde lang
ist es erlaubt, danach nicht mehr. Geprüft wird beim Senden, also
gilt sie sofort und erlischt von selbst. Ihre Enden sind Sitze (Slot und Ordner): eine Nachfolge
behält die Kante, ein Slot in einem anderen Ordner fällt heraus.

- **`POST`** nur die Orchestratorin (sonst **403**): `{between:[<slot>,<slot>], why, minutes?}`,
  `why` höchstens 500 Zeichen, `minutes` größer 0 und höchstens 1440, ohne Angabe 60. Beide Slots
  müssen schlichte Sessions sein (Sender-Art `session`): keine Lane, keine MAIN, nicht sie selbst
  (**409**). Eine lebende Kante desselben Paars wird ersetzt. Beide Enden bekommen von der
  Rollenadresse der Orchestratorin einen Satz ins Postfach: „Du kannst Slot 3 bis 15:30 direkt
  schreiben (…); die Orchestratorin liest mit. Grund: …“. Antwort **201** `{ok, kante, told:[<ids>]}`.
- **`DELETE /api/self/kanten/<id>`** nur die Orchestratorin: schließt sie vor ihrem Ende, beide
  Enden bekommen „Deine Kante zu Slot 3 ist seit 15:10 geschlossen …“. Unbekannt oder vorbei: **404**.
- **`GET`**: der Orchestratorin jede Kante, einer Session ihre eigenen, lebende und die des letzten
  Tages: `{kanten:[{id, between, why, at, until, endedAt, live, untilText, messages:[{id, at, from,
  to, text}]}]}`. `messages` sind die Nachrichten, die nur diese Kante durchließ (höchstens 200 je
  Kante, solange der Postfach-Record sie hält).
- Das Board trägt die lebenden Kanten an der Session-Zeile (`GET /api/sessions`, `kanten:[{slot,
  until, why}]`) und zeigt sie als `↔ <slot>`.

Eine Kante gibt **nur das Schreiben** frei: kein `replyTo`-Recht an Dritte, kein Lesen fremder
Nachrichten, keine Land-, Deploy- oder Owner-Autorität.

### Owner liest und antwortet — `GET /api/messages`, `POST /api/messages/:id/reply`

Beide Routen benötigen das **Owner-Token**; ein Self-Token gewährt keinen Zugriff.
`GET /api/messages` liefert alle behaltenen Einträge neuestzuerst und verändert weder `readBy`
noch `readAt`. Optional filtert `unread=true` auf unquittierte, `unread=false` auf quittierte
Einträge; `to=program:<24-hex>` oder `to=role:orchestrator|controller` filtert die
Zieladresse. Beide Filter sind kombinierbar. Ungültige Filter antworten **400**.

Die Antwort enthält `{entries, unread, droppedFleetWide, unknown, history}`; `unread` zählt fleetweit vor
Filterung. Jeder Eintrag trägt zusätzlich `resolution`, bei jeder Abfrage neu berechnet:
`{ok:true, holder:{slot,openedAt}|null, note, escalatedTo:null|"orchestrator"|"owner"}` oder
`{ok:false,error}` bei einer nicht mehr auflösbaren Adresse. Record-Verlust und Deckel bleiben
als `unknown` sichtbar. Das Lesen durch den Owner ist keine Quittung einer Session.

`POST /api/messages/:id/reply` liest ausschließlich
`{payload:{kind:"text",text:"…"}, idempotencyKey:"…"}`. Es leitet
`from={kind:"role",role:"owner"}`, `to=parent.from` und `replyTo=parent.id` ab;
Adress- und Antwortfelder im Body werden mit **400** abgelehnt. Ein nicht mehr behaltener
Elterneintrag antwortet **404**, ein nicht zustellbares Ziel **409**. Die Antwortform ist dieselbe
wie beim Self-Senden: `{ok,existing,message}` und bei einer neuen Nachricht die aktuelle
`holder`-/`note`-/`escalatedTo`-Auflösung. Gleicher Owner-Schlüssel, Text und Elterneintrag liefern
idempotent dieselbe Id; derselbe Schlüssel für einen anderen Akt antwortet **409**. Die Garantie
gilt nur innerhalb der behaltenen Einträge unter `MESSAGES_MAX`, auch wenn der Elterneintrag
inzwischen vom Deckel verdrängt wurde.

Die Antwort bleibt an die Program- oder Rollenadresse des ursprünglichen Absenders gebunden.
`GET /api/self/messages`, `waitingOnMe` und der bestehende Nachrichten-Tick lösen sie beim
jeweiligen Lesen/Zustellen auf die dann gebundene Session auf. Die Owner-Route quittiert den
Elterneintrag nicht. Fragen an den Owner laufen weiterhin über die Rückfrage-Kette.

## Arbeitsorte — `GET /api/worktrees` (Owner)

Eine reine Leseroute ohne Slot-Auswahl: `repos` kommt aus `server.ts#knownRepos`
(Dispatch-Repo plus Repos belegter Slots), kanonische Duplikate werden zusammengeführt.
Repos ohne diese Registrierung werden nicht durchsucht. Query-Selektoren, insbesondere freie
`repo`/`path`-Werte, werden mit 400 verweigert; der vorhandene Owner-Auth-Kanal bleibt gültig.
Self-, Share- und Steward-Credentials geben keine Leseberechtigung.

Wire-Typ: `src/protocol.ts#Workplaces`. Die Antwort trägt `measuredAt` und `cacheMs:3000`.
Je Repo stehen `branches` (immer main, overhaul nur bei vorhandenem lokalen Ref) und alle
`worktrees` aus `listWorktrees`, einschließlich Haupt-Checkout, Detached- und slotloser Einträge.
Branch-`distance` zählt `{ahead,behind}` exklusiv erreichbare Commits gegen main, keine
Zeit- oder First-Parent-Schätzung. Worktree-`base` ist die gespeicherte Lane-Basis samt `baseSha`,
sonst main; `distance` misst HEAD gegen genau diese Spitze. Eine fehlende Basis bleibt null.
Eine aus Ref oder gespeicherter `baseSha` bekannte Basis bleibt auch bei Graphfehlern erhalten;
nur der Abstand hängt vom Graph ab. `session:{slot,openedAt}` wird zusammen mit der Basis vor
dem Status-Await festgehalten und beim Antworten nur übernommen, wenn der aktuelle Occupant
beide Identitätswerte unverändert trägt. Sonst session:null mit session-changed-since-measurement.
`target:{branch,head,behind,landed,landedAs,basis}` nennt das aktuelle Lane-Ziel (gespeichertes
base, sonst main) und dessen Ref-Spitze. behind zählt Ziel-Commits seit der gespeicherten Basis,
unabhängig vom Abstand Worktree-HEAD..Basis. basis ist land-note: landed:yes braucht eine
fleet/land-Note mit dem Worktree-Branch auf einem Commit in der Ziel-Historie; landedAs ist
dieser Commit. Das beweist die genannte Land-Notiz, keine Gleichheit mit dem heutigen HEAD.
landed:no setzt bekannte eigene Commits (ahead>0), lesbare vollständige Notizen und keinen
Treffer voraus. Ohne eigene Commits bleibt landed:null mit nothing-to-land. Unlesbare,
malformierte oder gedeckelte Notizen, unbekanntes ahead oder unbekannte Ziel-Historie liefern
null mit benanntem Grund. Positive Notizbelege bleiben auch bei Deckel gültig, wenn ihre
Zugehörigkeit zum Ziel belegbar ist. `landNotes:{truncated}` benennt je Repo den Notizdeckel;
unlesbar ist truncated:null mit land-notes-unreadable.
`checks:{local,preview,gate,audit}` sitzt auf jeder Worktree-Zeile. Jede Stufe ist null oder
`{state,head,at,fails,stale}`. state ist running|green|red|skipped|waiting; head ist die
auf der Quelle aufgezeichnete Commit-SHA, at deren Ergebnis-/Start-/Angebotszeit (Millisekunden).
`stale:true` heißt head ungleich dem gemessenen Worktree-HEAD, false heißt Gleichheit. Eine
fehlende SHA oder Zeit bleibt null mit `checks.<stufe>.head|at|stale` in reasons; insbesondere
hält ein laufender Land-Gate heute keine gemessene Kandidaten-SHA und erfindet keine.
Zuordnung geschieht nach kanonischem Repo und Branch, niemals allein nach Slot. Historische
Ergebnisse bleiben bei abweichender SHA sichtbar und werden stale, auch nach Slot-Recycling.

- local: die jeweils neuesten `/api/self/jobs`-Beweise pro Kommando auf der SHA des neuesten
  Angebots. running/waiting geht vor red, danach skipped/green. Grün behauptet nur diese
  gehaltenen Kommandos, keine vollständige lokale Verify-Kette. Vor-Ort-Kommandos ohne Job
  sind nicht gehalten und fehlen hier. Ein später eintreffendes altes Ergebnis ersetzt kein
  neueres Angebot.
- preview: das neueste Suite-Angebot nach offeredAt, einschließlich geteilter Läufe und
  Ergebnis. Eine gemessene remote.clonedSha hat Vorrang vor der angebotenen commitSha.
- gate: letzter zuordenbarer Merge-Versuch aus mergeLast/mergeParked oder dessen fleet/land-Note;
  ein laufender branchgebundener Server-Gate kann running melden. candidateSha trägt die
  Kandidatenidentität. Ein im Merge-Eintrag selbst gehaltenes repo hat Vorrang. Ohne dieses
  Legacy-Feld nimmt die Projektion an, dass der aktuelle Slot-Inhaber mit demselben Branch und
  Repo den Eintrag zuordnet; alternativ belegt eine Land-Note Branch und candidateSha.
  verify.mainSha ist die Integrationsbasis und wird nicht als Kandidat
  ausgegeben. Ein explizites ok:null ohne Timeout-/Wait-/Server-Ausfall ist skipped;
  diese drei Ausfälle und eine fehlende Verify-Quittung bleiben null mit Grund.
- audit: neuestes gehaltenes Audit mit covers für diesen Branch, oder sein laufender/geplanter
  Audit, einschließlich ungeteilter und geteilter Helper-Claims. Alle Audit-Beobachtungen
  werden nach covers[].at, dem Landzeitpunkt, geordnet, bei Gleichheit nach Beobachtungszeit
  (Abschluss oder Start). Wartende Arbeit nutzt den vorhandenen auditClaimableSince-Zeitpunkt,
  falls später als der Cover; ohne diese flüchtige Quelle bleibt ihre Zeit die Cover-Zeit.
  Die angezeigte at ist diese Ergebnis-, Start- oder Claimability-/Cover-Zeit; ein spät
  abgeschlossenes älteres Audit verdeckt deshalb keine Arbeit für ein neueres Land. head ist mainSha beziehungsweise das wartende mainAfter; diese Integrations-SHA
  ersetzt nicht die Lane-SHA. not-applicable und eine geparkte Queue ohne Audit-Kommando
  sind skipped. unknown wird null mit audit-unmeasured.

Fehlende/entfallene Angebote heißen local-not-retained beziehungsweise preview-not-retained,
ein fehlender Gate gate-not-retained. Das Audit nennt audit-not-retained oder die eingeschränkte
Lesung audit-history-capped|malformed|unreadable. Diese Gründe beweisen keine historische
Abwesenheit. Fail-Namen sind auf 20 Einträge und je 160 Zeichen gedeckelt und redigiert:
Credential-Schlüssel einschließlich x-fleet-self-token entfernen auch einen Wert nach einem
Leerzeichen-Schema; allein stehendes Bearer und token-Queryparameter ohne URL-Schema ebenfalls.
IPv6-Adressen, auch geklammert in URLs und mit eingebettetem IPv4, werden ebenfalls geschwärzt.
Keine rohen Tails, Helper-Namen, Netzwerkadressen oder Zugangsdaten werden übernommen.

Fixture-Ausschnitt bei Worktree-HEAD bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb:

```json
{"checks":{
  "local":{"state":"green","head":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","at":300,"fails":[],"stale":false},
  "preview":{"state":"red","head":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","at":300,"fails":["fixture rejection"],"stale":true},
  "gate":null,
  "audit":{"state":"waiting","head":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","at":100,"fails":[],"stale":false}
},"reasons":[{"field":"checks.gate","reason":"gate-not-retained"}]}
```

Die zusätzliche Liste `stands` (`src/protocol.ts#WorkplaceStand`) beschreibt die Git-Version
jedes Trägers. `repo` ist der kanonische **lokale Vergleichs-Checkout**, bei Helfern die Quelle
für Daemon-Updates beziehungsweise diesen Fleet-Server; er behauptet keinen Pfad auf dem Helfer.
Die Antwort ergänzt die Boot- und Daemon-Quellrepos, falls sie nicht in `knownRepos` stehen.
Sie bleibt auf registrierte Repos und diese beiden Quellen begrenzt, ohne Dateisystemsuche.

| kind | head / basis | Zuordnung |
| --- | --- | --- |
| worktree | HEAD / worktree-head | alle Git-Worktrees; aktive Clone-Lanes zusätzlich mit direkt lokal gelesener HEAD |
| live-server | BOOT_HEAD / boot-head | laufender Prozess, unabhängig von heutiger Checkout-HEAD; INSTANCE_NAME oder null |
| test-instance | null / copy-unproven | je vorhandenem testinstanz.sh, Zustand weiterhin in der Worktree-Zeile |
| helper-daemon | daemonSha / heartbeat | je helperDevices-Eintrag, nur Fleet-Name; letzter gespeicherter Bericht |
| helper-repo | Checkout-HEAD / heartbeat | explizite Repo-Liste; Repo-Name und Fleet-Maschinenname, keine Helferpfade |
| helper-instance | null / checkout-unproven | wenn der vorhandene Heartbeat eine Instanz meldet; reportedCheckout separat |
| linked-instance | null / link-only | je FLEET_INSTANCES-Link, nur Name, repo:null; keine Verbindung zur Instanz |

`observedAt` nennt den lokalen Messbeginn, beim Daemon die vorhandene lastSeen-Zeit (auch Claim-
Touches können sie erneuern), bei Helferinstanzen deren gemeldetes at; eine unbekannte Zeit ist
null. Eine Heartbeat-SHA ist ein letzter Bericht, kein Beweis aktueller Erreichbarkeit.
`update:{state,main,mainSha}` zeigt den vorhandenen Update-Auftrag separat. main nennt dessen
Bundle-Ref; er beeinflusst niemals das Daemon-Vergleichsziel, das wie bei den übrigen Trägern
aus repoBases bzw. dem Haupt-Checkout-Branch kommt. mainSha ist dessen
Ergebnis-/Claim-SHA, niemals Ersatz für daemonSha; ohne Auftrag bleibt update:null mit Grund.
Testkopien melden bisher keine belegte laufende Git-Version: weder recordedSource.before noch
heutige Worktree-HEAD beweisen sie. Daher bleibt ihre head:null mit copy-running-version-unproven.
Helferinstanzen melden bislang nur Checkout-HEAD (helper-daemon/daemon.ts#instanceOf), keine
Boot-SHA ihres Prozesses. Daher head:null mit helper-instance-running-sha-unreported;
`reportedCheckout:{head,observedAt}` hält ihre gemessene Checkout-Version separat, ohne sie als
laufende Version auszugeben. Auch verlinkte Instanzen bleiben head:null mit linked-instance-sha-unreported; ihr Repo ist
unbekannt. Geräte-/Instanznamen fehlen nur mit benanntem Grund. Keine Netzwerkadresse, Geräte-ID,
Remote-URL oder Zugangsdaten werden in stands übernommen.

**Repos auf Helfer-Maschinen.** Die optionale Daemon-Konfiguration
`repos:[{"name":"example-repo","path":"~/example-repo"}]` erweitert ausschließlich den vorhandenen
`POST /api/helper/device`-Heartbeat um `repos:{at,repos:[...]}`. Der Pfad bleibt in der lokalen
Konfiguration; der Bericht trägt nur den eindeutigen Repo-Namen. Kein Suchen nach Repos,
kein fetch oder zusätzlicher Netzaufruf. Ohne Konfiguration bleiben die Daemon-Heartbeat-Bytes
unverändert. Ein explizites `repos:[]` meldet keine konfigurierten Repos; fehlendes `repos`
bedeutet **unberichtet**, löscht auf einem echten Heartbeat die vorherige Repo-Meldung und
wird in stands als `helper-repo` mit `repo:null, head:null, remote:null`,
`coverage:{state:"unreported",reason:"repos-unreported"}` sichtbar. Ein bloßer Claim-Touch
löscht die letzte Meldung nicht und erneuert deren Messzeit nicht.

Je gemeldetem Repo erscheint ein eigener `helper-repo`-Träger mit `repo` als Repo-Name,
`name` als Fleet-Maschinenname, `path:null`, `basis:"heartbeat"`, `codeScope:"repository"`,
`observedAt` als Daemon-Messzeit, `reportedBranch`, `remotes` und
`coverage:{state:"complete"|"incomplete",reason:null|<Grund>}`. `head` ist die gemessene
Checkout-SHA, kein laufender Prozess. Unlesbares Repo: head/Branch/Remotes null, reason
`unreadable`; ein konfiguriertes Unterverzeichnis statt der Repo-Wurzel nennt `not-repo-root`
mit head/Branch/Remotes null (Git-Wurzel und Konfiguration werden nach realpath verglichen).
Ein abgebrochener Messlauf nennt `budget`. `target:null` mit
`helper-target-unreported`: ein fremdes Repo wird niemals über einen lokalen Namensgleichstand
zugeordnet oder auf diesem Server gelesen. `remote:"none"` bezeichnet keine konfigurierten
Remotes; sonst führt `remote` die lokal gespeicherten Remote-Refs mit Name, SHA, eindeutiger
Merge-base und `distance:{ahead,behind}`. `remotes` führt auch konfigurierte Namen ohne lokale
Refs. Remote-URLs, Helferpfade, Geräte-IDs, Adressen und rohe Git-Fehler werden nicht getragen.
`codeBehind:null` mit `helper-code-paths-unreported`, da der Bericht keine Änderungspfade misst.
`refUpdatedAt` kommt nur aus dem letzten lokalen Reflog-Eintrag des jeweiligen Refs;
`refAgeMs` misst dessen Alter bei Antwort-Messbeginn. Ohne Reflog sind beide null mit Grund.
Das Alter beweist keinen aktuellen Remote-Stand. Detached HEAD hat reportedBranch:null mit
Grund; die SHA bleibt gemessen. Ein Repo-Bericht ist keine vollständige Platteninventur.

Deckel dieser Erweiterung: **32 KiB für repos**, **36 KiB für einen Heartbeat mit repos**,
8 Repos (größere Config wird verweigert), je Repo 8 Remote-Namen und 8 Remote-Refs;
512 exklusive Commits je SHA/Ref-Vergleich. Überschreitungen bleiben sichtbar als
`remote-cap`, `ref-cap` oder `commit-cap`, mit incomplete coverage und unbekannten betroffenen
Vergleichen. Kein Wert wird als null ohne Grund ausgegeben. Ganze Messung höchstens 5 Sekunden,
je Git-Prozess 750 ms und 32 KiB stdout; Cache 60 Sekunden ab Messbeginn, auch für Fehler.
Cache-Treffer behalten die Messzeit. Der stands-Cache-Schlüssel enthält die Repo-Meldung.
Die Eingangsprüfung isoliert falsche Repo-/Ref-Formen, doppelte Namen, unsafe labels,
zusätzliche Felder und ungültige/null-widersprüchliche Distanzen je betroffener Zeile: deren
unbelegte Felder werden null mit `invalid-report`, die Abdeckung incomplete. Gesunde Nachbarzeilen
und andere Heartbeat-Felder einschließlich daemonSha bleiben erhalten. Eine kaputte/über 32 KiB
liegende Repo-Hülle ergibt eine unbekannte Repo-Zeile; nur die Gesamtüberschreitung von 36 KiB
verweigert den Heartbeat mit 400. Persistierte Meldungen durchlaufen dieselbe Zeilenprüfung.
Der Daemon liest vollständige `refs/remotes/...`-Namen und entfernt ausschließlich dieses Präfix;
ein gleichnamiger lokaler Branch verändert weder Ref-Identität noch Vergleich.

Fixture-Wire (Repo ohne konfigurierten Remote):

```json
{"kind":"helper-repo","repo":"example-repo","name":"workhorse","path":null,
 "head":"1111111111111111111111111111111111111111","basis":"heartbeat",
 "codeScope":"repository","observedAt":1700000000000,"reportedBranch":"main",
 "remotes":[],"coverage":{"state":"complete","reason":null},"target":null,"remote":"none","update":null}
```

`target:{ref,head,mergeBase,distance,codeBehind,reasons}` vergleicht die Träger-SHA mit dem
lokalen Zielbranch: bei belegten Lanes ihre aufgezeichnete Basisbranch, sonst repoBases, sonst
der Branch des Haupt-Checkouts. `distance:{ahead,behind}` zählt die exklusiv erreichbaren
Commits in beiden Richtungen. mergeBase ist der einzige gemeinsame Abzweigpunkt; bei mehreren
besten Basen, fehlenden Objekten oder unverbundener Geschichte bleibt er null mit Grund.
Eine Clone-SHA, deren Objekt in der Quellrepo fehlt, bleibt trotzdem sichtbar; der Vergleich
bleibt unbekannt. Es werden keine Clone-Refs gespiegelt.

`remote` ist **"none"**, wenn das Repo keine konfigurierten Remotes besitzt: ein eigener Zustand,
kein Fehler und kein null. Sonst nennt die Liste jeden konfigurierten Remote-Namen und dessen
lokal vorhandene Zielspitze. Ein vorhandenes Upstream-Ref des Zielbranches bestimmt den
Branch-Namen beim zugehörigen Remote; sonst gilt refs/remotes/<name>/<zielbranch>. Jede Zeile
trägt denselben Git-Vergleich sowie `name,refUpdatedAt,refAgeMs`. Ein konfigurierter Remote ohne
passendes Ref bleibt eine Zeile mit head:null und local-ref-missing. refUpdatedAt ist die Zeit
des letzten **lokalen Reflog-Eintrags** für genau dieses Ref, refAgeMs der Abstand zum
Antwort-Messbeginn measuredAt. Fehlendes/abgelaufenes Reflog liefert null mit
ref-update-time-unrecorded. Das Alter beweist keinen aktuellen Remote-Stand; kein fetch,
ls-remote oder Netzaufruf erfolgt. Nicht darstellbare Remote-Namen liefern remote:null mit Grund.

`codeScope` benennt die Zuordnung von `codeBehind`: server verwendet denselben lokalen
Importgraph und roleOf wie deployGap, zusätzlich sind nicht server-importierte helper-daemon/
Dateien anderer Laufzeitcode; helper-daemon verwendet den lokalen Importgraph ab helper-daemon/daemon.ts und
Runtime-Manifeste; Dokumentation und Test-/Bundle-Dateien bleiben fremd. Ein unlesbarer oder
auf 4000 Dateien gedeckelter Daemon-Graph lässt andere Pfade unbekannt. repository zählt alle Änderungen außer Markdown als betroffen. Geprüft werden die
Netto-Änderungspfade zwischen mergeBase und Zielspitze (`git diff --name-only -z
--no-renames <mergeBase> <target> --`), einschließlich Änderungen aus Merge-Auflösungen.
Zwischenzeitlich vollständig zurückgenommene Änderungen zählen nicht als Code-Rückstand. Kein Rückstand ergibt false; sicher betroffener Code true; nur bekannte fremde
Pfade false; ungeklärte Zuordnung ohne positiven Treffer null mit code-ownership-unproven.
Beide Laufzeit-Zuordnungen lesen den lokalen Checkout-Importgraph, keinen historisch ausgeführten
Prozessgraph; dieselbe Grenze wie deployGap. Unbekannte Werte tragen immer benannte reasons.

Kosten: weiterhin Nachfrage-Cache 3000 ms ohne Tick. Zwei lokale Git-Lesungen je Vergleichsrepo
(Refs und Remote-Namen); gleiche SHA/Ref/Scope-Vergleiche und Pfadbereiche werden innerhalb der
Messung zusammengeführt. Je einzigartigem Vergleich höchstens merge-base + rev-list, bei
Rückstand eine geteilte Pfadlesung; je Remote-Ref einmal Reflog. Repos werden für stands seriell,
Träger je Repo mit höchstens sechs Arbeitern gelesen. Deckel: 20 Remotes (darüber remote:null),
100000 exklusive Commits (darüber distance:null), 2000 verschiedene Änderungspfade (darüber
codeBehind:null), jeweils mit Grund; Git-Lesungen nutzen den bestehenden Timeout. Repos und
Träger werden nicht still gekürzt. Helferberichte verändern den Cache-Schlüssel; Antworten
zeigen measuredAt, nicht vermeintliche Netzwerkfrische. Die bestehende Statusprobe einer
Testkopie bleibt lokal; fremde Instanzen oder Helfer werden nie angesprochen.

Fixture-Wire-Ausschnitt (SHAs als Fixture-Werte):

```json
{"kind":"helper-daemon","repo":"/fixture/fleet","name":"workhorse","path":null,
 "head":null,"basis":"heartbeat","codeScope":"helper-daemon","observedAt":1000,
 "target":{"ref":"refs/heads/main","head":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
 "mergeBase":null,"distance":null,"codeBehind":null,"reasons":[
 {"field":"mergeBase","reason":"stand-or-ref-sha-unavailable"},
 {"field":"distance","reason":"stand-or-ref-sha-unavailable"},
 {"field":"codeBehind","reason":"stand-or-ref-sha-unavailable"}]},
 "remote":"none","update":{"state":"reported","main":"main","mainSha":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"},
 "reasons":[{"field":"head","reason":"daemon-sha-unreported"},
 {"field":"path","reason":"no-local-worktree-path"}]}
```

Clone-Lanes gehören nicht zur Git-Worktree-Liste; stands enthält ihre lokale SHA zusätzlich.

```json
{"repos":[{"repo":"/fixture/repo","branches":[
  {"branch":"main","head":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","distance":{"ahead":0,"behind":0},"reasons":[]},
  {"branch":"overhaul","head":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","distance":{"ahead":1,"behind":0},"reasons":[]}
],"worktrees":[{"path":"/fixture/worktree","primary":false,"branch":"overhaul",
  "head":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "base":{"branch":"main","head":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},
  "distance":{"ahead":1,"behind":0},"session":null,
  "target":{"branch":"main","head":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","behind":0,
    "landed":"no","landedAs":null,"basis":"land-note"},
  "checks":{"local":null,"preview":null,"gate":null,"audit":null},"template":"missing","testinstanz":null,
  "reasons":[{"field":"testinstanz","reason":"missingScript"},{"field":"target.landedAs","reason":"no-matching-land-note"},
    {"field":"checks.local","reason":"local-not-retained"},{"field":"checks.preview","reason":"preview-not-retained"},
    {"field":"checks.gate","reason":"gate-not-retained"},{"field":"checks.audit","reason":"audit-not-retained"}]}],"landNotes":{"truncated":false},"reasons":[]}],
 "measuredAt":2000000000000,"cacheMs":3000}
```

`template` ist present bei einer ausführbaren regulären `testinstanz.sh`, missing bei fehlender
oder nicht ausführbarer Vorlage, null bei nicht lesbarer Metadatenmessung. `testinstanz`
enthält `{state,instance}` aus demselben `status --json` und `testinstanzObservation` wie der
bestehende Testinstanz-Vertrag unten. `recordedSource.before/after` bleibt der damalige Stand;
Worktree-HEAD ersetzt ihn nicht, `copyHead` bleibt null. Ablauf bleibt expired. Die Liste misst
keine zusätzliche aktuelle Dirty-/Source-Beobachtung; dafür dient der vorhandene Read/Refresh.
Sie startet, öffnet, stoppt und bereinigt keine Instanz. URLs und rohe Script-Ausgaben fehlen.
Nicht lesbare Werte sind null mit `reasons:[{field,reason}]`, etwa worktree-list-unreadable,
branch-refs-unreadable, commit-graph-unreadable, commit-graph-capped, base-unreadable,
template-unreadable, missingScript, instance-unreadable-or-busy oder instance-field-unrecorded.
`session:null` ohne Grund ist beobachtete Nichtbelegung; ein Wechsel nennt seinen Grund.
`branch:null` mit detached-head bezeichnet einen Detached-HEAD.

Kosten: maximal fünf lockfreie Git-Aufrufe je bekanntem Repo bei einer Cache-Neuberechnung:
rev-parse --show-toplevel, worktree list, show-ref, ein gemeinsamer rev-list --parents für
Ref-/Worktree-/Basis-Spitzen und EIN git log --notes=fleet/land für alle Ziel-Spitzen gemeinsam.
Der Toplevel muss dem kanonischen Repo-Pfad entsprechen; ein fehlendes eigenes Git-Verzeichnis
liest dadurch niemals Worktrees eines Elternrepos. Notizen werden höchstens einmal je Repo
und Neuberechnung gelesen, mit denselben Deckeln wie deployGap (20 Notizen, 200 Commits).
Der Graph hat einen Deckel von 100000 Commits; bei Überschreitung bleiben alle Abstände null.
Instanzstatus benötigt höchstens einen begrenzten status-Aufruf je vorhandener Vorlage,
mit maximal sechs gleichzeitig je Repo. Der 3-s-Cache teilt gleichzeitige Reads und bindet sich
an Repo- und Occupant-/Basis-Auswahl; Git-/Script-Werte behalten ihre Messzeit bis zum Ablauf.
Die Prüfstände werden im selben Cache aus den bestehenden, bereits gedeckelten Job-Registern,
Merge-Verdikten, Server-Läufen und der Audit-Queue gelesen. Ein gemeinsamer Ledger-Read je
Neuberechnung liest nur die letzten 256 KiB aus active und .1 von post-land-audits.jsonl,
höchstens 200 valide Zeilen insgesamt; angeschnittene Zeilen werden verworfen. Keine zusätzlichen
Git-Aufrufe für checks, keine neue Speicherung. Es gibt keinen neuen Tick und keine
Hintergrund-Pollschleife.

`deployGap` trägt zusätzlich `lands:[{sha,branch,task,at,reasons}]` und `truncated`.
Die Lands sind ausschließlich Commits mit einer `fleet/land`-Note im Bereich bootHead..head,
neueste zuerst; branch und at kommen aus der Note, task aus task oder actor.task.
Fehlende Legacy-Taskbindung bleibt null mit land-task-unrecorded-or-unreadable. Unlesbare JSON-
Notizen behalten ihre Commit-Sha und nennen die unlesbaren Felder. Andere Notizfelder fehlen.
Deckel: 20 Lands und 200 untersuchte Commits; `truncated:true` bedeutet, dass mindestens einer
der Deckel die vollständige Aufzählung verhindert. Ein zusätzlicher lockfreier git log liest
Notizen und Bereich gemeinsam; Cache 3 Sekunden, an head gebunden. Fehlende Notiz ist kein
Land. Unlesbarer Bereich/Notizref: lands und truncated null mit land-notes-unreadable; ein
unlesbarer Boot-/Head-Stand nennt boot-head-unreadable/head-unreadable. Beim leeren Deploy-
Abstand stehen lands:[], truncated:false. Land-, Verify- und Deploy-Aktionen bleiben getrennt.

## Ein Arbeitsort ohne Session — `POST /api/worktrees` (Owner)

Die Tür hinter der Startfenster-Wahl „Branch" (c4639cfe): ein Worktree auf neuem Branch,
**ohne Session**. Sie ruft `server.ts#createWorktree` und sonst nichts — kein Slot, kein Spawn,
kein Lane-Buchstabe, nichts, was Lane-Deckel oder Dispatcher zählen. Owner-Credential wie
`POST /api/lanes`.

```
curl -s -X POST -H "authorization: Bearer $FLEET_TOKEN" -H 'content-type: application/json' \
  -d '{"repo":"<repo>","branch":"<neuer branch>"}' http://<fleet-host>:<port>/api/worktrees
```

Body: `repo` und `branch` (Pflicht, Strings), `title?`, `harness?`. Ein leerer `branch` nimmt
den Namen, den `createWorktree` selbst vergibt (`fleet/<stamp>-<slug aus title>-<hex>`); `title`
wirkt nur dort. `harness` nennt, wer den Ort öffnen wird — das private Scaffold folgt ihm
(`server.ts#laneScaffoldFor`); ohne `harness` gilt der Default-Adapter. Die Form ist immer
`worktree` (`form:"clone"` ist 400): ein Klon steht nicht in `git worktree list` und damit in
keiner Arbeitsorte-Antwort. Das Repo muss eines sein, das `GET /api/worktrees` listet
(`server.ts#workplaceRepoList`), sonst 400 — die Tür legt keinen Ort an, den die Sicht nicht zeigt.

Antworten: **201** `{ok, repo, path, branch}`; **409** bei schon vorhandenem Branch oder
Worktree-Pfad; **400** bei fehlerhaftem Body, unbekanntem Harness, Main-only-Harness, fremdem Repo
oder ungültigem Branchnamen. Der Ort steht sofort in der nächsten `GET /api/worktrees`-Antwort
(die Tür verwirft den 3-s-Cache), mit `session:null`.

Fortgesetzt wird er über die bestehende Sitz-Tür: `POST /api/lanes {repo, attach:<path>}` setzt
eine Session auf ihn; erst dann ist er eine Lane. `POST /api/slots/:id/open-worktree` legt immer
einen NEUEN Worktree an und setzt keinen vorhandenen fort. Weg damit: `POST /api/worktrees/discard`.

## Testinstanz — bekannte Arbeitsorte, Lesen und ausdrückliche Gesten

Eine Testinstanz ist eine isolierte Vorschau, kein Verify-Signal. Haupt-Checkout und slotlose
Git-Worktrees sind als **Quelle einer Kopie** erlaubt. Der laufende Quellserver, Quellrefs und
Quellinhalt werden dadurch nicht gestartet, gestoppt oder verändert. Ein Klon außerhalb des
Git-Worktree-Registers ist hier unsupported. Client und DOM gehören zur Arbeitsort-Karte A.

Alle folgenden Türen stehen hinter dem bestehenden **Owner-Authvertrag**. Ohne Auth, mit
Lane-Self-Token oder Share-Cookie: 401. Metadata enthält keine Tokens oder credentialhaltigen
URLs; erst die getrennte POST-Geste `open` liefert den Öffnungslink. Ein GET öffnet nichts.

| Ziel | Read | ausdrückliche Aktion |
|---|---|---|
| belegter Slot-Arbeitsort | `GET /api/slots/:id/testinstanz` | `POST /api/slots/:id/testinstanz` |
| bekannter Haupt-Checkout oder slotloser Worktree | `GET /api/worktrees/testinstanz?repo=<repo>&path=<path>` | `POST` derselben URL |
| bestehender Maschinenindex | `GET /api/testinstanzen` | keine Aktion über den Index |

`repo`/`path` sind URL-kodierte Auswahlwerte aus bekannten Repos und deren `git worktree list`,
keine freie Pfadvollmacht. Die Query wählt auch bei POST das Ziel **vor** dem Body-Await. Die
kanonischen Pfade müssen existieren; der Haupt-Checkout wird über den primary-Eintrag gemessen.
Der Body ist exakt `{action:"up"|"down"|"refresh"|"open", ttlMin?:number,
mode?:"mixed"|"snapshot"}`. `ttlMin`: ganze Zahl 1–1440, Default 240. `mode`: Default mixed;
snapshot nutzt die vorhandene bereinigte historische Kopie. Andere Modi (auch full) werden
verweigert, ohne Rückfall. Pfad, Shell, Command, URL und zusätzliche Bodyfelder: 400.

Read und Refresh liefern beispielsweise:

```json
{
  "ok": true,
  "state": "up",
  "worktree": "/known/repo/worktree",
  "mainCheckout": false,
  "port": 8912,
  "expiresAt": 2000000000000,
  "source": {
    "repoKey": "/known/repo",
    "worktreeKey": "/known/repo/worktree",
    "path": "/known/repo/worktree",
    "mainCheckout": false,
    "branch": "feature",
    "head": "0123456789012345678901234567890123456789",
    "dirty": 2,
    "fork": null,
    "measuredAt": 1999999000000,
    "ageMs": 500,
    "freshness": "fresh"
  },
  "instance": {
    "state": "up",
    "recordedSource": {
      "path": "/known/repo/worktree",
      "before": {"head": "0123456789012345678901234567890123456789", "branch": "feature", "dirty": 1, "measuredAt": 1999998000000},
      "after": {"head": "0123456789012345678901234567890123456789", "branch": "feature", "dirty": 1, "measuredAt": 1999998001000}
    },
    "copyHead": null,
    "mode": "mixed",
    "copyStartedAt": 1999998000000,
    "copyFinishedAt": 1999998001000,
    "builtAt": 1999998002000,
    "startedAt": 1999998003000,
    "expiresAt": 2000000000000,
    "remainingTTL": 1997000,
    "port": 8912,
    "procStatus": "alive",
    "httpStatus": "healthy",
    "identity": "matched",
    "observedAt": 1999998003000,
    "ageMs": 0,
    "freshness": "fresh"
  }
}
```

Zeitangaben im Wire sind Unix-Millisekunden; `remainingTTL` ist Millisekunden, bei Ablauf 0.
`source` und `instance` sind getrennte Beobachtungen. Source-HEAD **jetzt** ersetzt niemals die
beim Kopieren gemessenen `recordedSource.before`/`after`. Die Kopie enthält keine Git-Metadaten,
und zwei HEAD/dirty-Messungen beweisen keine bytegleiche Version während der Kopie: `copyHead`
bleibt deshalb null. Copy- und Buildzeiten stammen aus getrennten Scriptmessungen (Sekunden,
im Wire zu Millisekunden umgerechnet). Dirty ist die Anzahl der Porcelain-Zeilen. Ein belegter
Lane-Fork wird nur bei auflösbarer gespeicherter `base`/`baseSha` ausgegeben; sonst `fork:null`.
Null bedeutet **unknown**, niemals sauber, identisch oder kein Fork.

GET misst den bekannten Instanzstatus neu und verwendet die zum identischen Ziel gehörende
Quellbeobachtung aus dem Speicher. Beim ersten Read wird Git gemessen; `refresh` liest Git neu,
setzt `measuredAt` neu und startet keine History-, Suite-, Modell- oder Automationsaktion.
Source-Cache: bis 30 000 ms fresh, danach stale; fehlender HEAD/Dirty unknown. Instanzstatus:
frisch gemessen, bei unbestimmtem Zustand unknown. Alte Statefiles ohne Herkunft/Zeiten liefern
null, keine erfundenen Fakten. Read schreibt weder Expiry/Cleanup noch State, TTL, Instanzinhalt
oder Quellrefs; Gitreads laufen mit `GIT_OPTIONAL_LOCKS=0`.

| `state` | Bedeutung |
|---|---|
| `not-running` | keine bekannte Instanz oder gemessener Prozess beendet |
| `up` | bekannte Prozessidentität und erfolgreiche HTTP-Messung |
| `expired` | Ablauf beobachtet; Aufräumen ist ein anderer Akt |
| `http-failed` | Prozessidentität bestätigt, HTTP-Messung fehlgeschlagen |
| `http-timeout` | Prozessidentität bestätigt, begrenzte HTTP-Messung abgelaufen |
| `unknown` | Messung, Identität oder alter State nicht belegt |

`procStatus`: alive/dead/unknown; `httpStatus`: healthy/failed/timeout/unknown.
Legacy-Scriptstatus `up pid …` liefert Prozessbehauptung, aber keine belegte Prozessidentität
oder HTTPgesundheit (`identity`/`httpStatus`: unknown). `ttl: EXPIRED` ohne `expiresAt` liefert
`state:"expired",expiresAt:null`; das ist kein fehlender Worktree. Der Maschinenindex führt
expired ebenfalls getrennt. Sein bare URL ist credentialfrei und keine Öffnungsgeste.

`up` liefert dieselben Metadaten; `down` liefert `{ok:true,state:"not-running",worktree}`.
`open` liefert `{ok:true,worktree,state:"up",url,port,expiresAt}` nur für ein gültiges
HTTP-Origin mit eigenem Host/Port 8900–8999, Pfad `/`, ohne Userinfo/Fragment. Öffnungslinks
enthalten das Instanzcredential und gehören weder in Metadata noch Logs oder Bilder.
Die HTTP-Gesundheitsmessung verwendet ausschließlich den gespeicherten, lokal validierten Host
und Port, festen `/api/sessions`-Pfad und das eigene Token; Timeout 1 s, Redirects werden nicht
verfolgt. Fehlende Eigentums-/Endpointbelege ergeben unknown, keine fremde HTTP-Messung.

Beide Routen binden vor/nach Awaits die kanonische Repo-/Register-/Worktree-Identität
(inklusive Inode/Geburt), Slot zusätzlich `slot+openedAt+sessionId+cwd` und Lanezuordnung.
Entfernt, ersetzt, moved oder fremd: 409 `refusal:"target-changed",state:"unknown",nullSpawn:true`;
kein altes Resultat wird an den neuen Occupant geschrieben. `nullSpawn` bezeichnet hier keinen
weiteren Spawn nach dem verworfenen Ziel; eine bereits begonnene isolierte Scriptaktion kann
vor der späteren Revalidierung gelaufen sein. Busy ist pro kanonischem Worktree, auch ohne Slot.
Weitere benannte Refusals: 409 unknown-worktree/removedWorktree, missingScript, busy,
script-failed; 400 invalidTTL/unavailable-mode. Raw Scriptfehler werden nicht ausgeliefert.

`GET /api/sessions` enthält je Slot `workplace:null` oder
`{path,mainCheckout,measuredAt}`. Null ist noch nicht belegt oder Occupant/Checkout gewechselt.
Die Worktree-Board-Zeilen tragen dasselbe `workplace`-Objekt, aus dem Register gemessen;
der Client braucht Haupt-Checkout oder Quellpfad nicht aus Namen zu raten.

Die Scriptkopie schließt `.git`, `node_modules`, `.env*`, `fleet.pid`, `fleet.json*` und
`*.jsonl` aus. Vor dem Serverstart wird die Quellidentität nochmals geprüft. Eigenes HOME,
Socket, Token, Harness-Shims und `FLEET_CMD=true` bleiben erhalten; snapshot hält Dispatch und
Autos aus und bereinigt historische Slot-/Task-/Program-/Report-/Attentiondaten. `down` und
Patch signalisieren nur den eigenen gespeicherten PID mit passender Prozessgeburt (Locale C)
und belegtem Portbesitz. Führende/nachlaufende Format-Leerzeichen werden bei beiden Geburtswerten entfernt; der Zeitwert wird exakt verglichen. Fremder/al­ter State oder unbekannter Socketbesitz wird verweigert.
Keine Live-Bindings, Helper-/Job-/Watch-Übertragung, Merge/Land/Deploy/Undo oder neuen Grants.

### Das Band in der Testinstanz (ranke-notiz R11)

Eine mit `testinstanz.sh up` gestartete Instanz zeigt oben eine ruhige Zeile: Zweig, Stand beim
Start (kurze Sha) und was davon noch nicht im Ziel ist — „3 Commits noch nicht auf overhaul“,
„1 Commit und 2 Dateien ohne Commit noch nicht auf overhaul“, „alles schon auf overhaul“; fehlt
eine Angabe, steht „unbekannt“ („Stand unbekannt“, „Ziel unbekannt“; ohne gemessene Ziel-Sha oder
Zählung „Abgleich mit ‹ziel› unbekannt“). Eine Zeile, solange sie passt; lange Namen brechen in jeder
Breite um, nichts wird abgeschnitten. Die Live-Instanz zeigt kein Band.

- **Messung vor dem Kopieren:** `testinstanz.sh#ti_measure` liefert
  `{head,branch,dirty,measuredAt,target:{branch,head,ahead}|null}` und wird unverändert als
  `sourceBefore=` gespeichert (die vier bisherigen Felder bleiben, `status --json` und
  `recordedSource.before` lesen weiter nur diese). `./testinstanz.sh source` druckt dieselbe
  Messung, ohne etwas zu starten. `ahead` zählt Commits von `head`, deren Änderung nicht auf dem
  Ziel liegt (`git rev-list --count --no-merges --cherry-pick --right-only ziel...head`): eine per
  Rebase gelandete Lane zählt 0, ein Merge des Ziels in die Lane zählt nicht mit. Grenze, bewusst
  hingenommen: auch ein Merge mit eigener Konfliktauflösung zählt nicht mit (Lanes landen per Rebase,
  das ist der seltene Rand). `dirty` ist die Zahl der Porcelain-Zeilen.
- **Ziel, nie geraten:** `FLEET_TI_TARGET`; der Server setzt es bei `up` auf die aufgezeichnete
  Basis des Slots, der den Arbeitsort belegt (`Slot.worktree.base`), ein Arbeitsort ohne Session
  bekommt keins. Von Hand in einer Lane-Pane liest das Script `lane.base` aus `GET /api/self`
  (Token nur im Prozess, nie auf einer Kommandozeile). Sonst `target:null` → „Ziel unbekannt“.
- **An die Instanz:** `ti_serve` übergibt die gespeicherte Zeile als `FLEET_INSTANCE_SOURCE`
  (fehlt sie, `{}`). Der Server faltet sie mit `src/protocol.ts#instanceSourceFrom` und trägt sie
  als `instance.source` in `GET /api/sessions` — **nur wenn gesetzt**; ungesetzt oder leer (live)
  fehlt das Feld. Gesetzt, aber unlesbar: alle Felder null, das Band sagt „Stand unbekannt“.
- **Stand beim Start:** gemessen wird einmal bei `up`; spätere Commits im Worktree ändern das Band
  nicht, der Tooltip sagt das. Kein neuer Poll — der Client liest das Feld aus dem bestehenden
  Sessions-Poll (`src/client.ts#renderInstanceBand`), die Wörter kommen aus
  `src/protocol.ts#instanceBandText`.

Claims samt Mutationsprobe: `e2e/lanes-lifecycle.ts#instanceBandChecks`.

## jobs — `POST /api/self/jobs`, `GET /api/self/jobs/:id`, `POST /api/self/jobs/:id/withdraw`

Arbeit von hier nach dort auslagern, mit Quittung. Eine Session übergibt ihren **eigenen Baum** und
eine **erlaubte Kommandozeile** an ein Helfer-Gerät; zurück kommt ein Exit-Code, ein Log-Tail und ein
**Artefakt-Verzeichnis** (Pfad, sha256, Bytes). In diesem Schnitt wird **nichts hochgeladen** — die
Quittung NENNT die Dateien, sie liefert sie nicht.

```
curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"cmd":"bun run build","timeoutMs":900000,"artifacts":["dist/*.js"]}' \
  http://<fleet-host>:<port>/api/self/jobs
# -> {"jobId":"<12 hex>","job":{...}}
curl -s -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  http://<fleet-host>:<port>/api/self/jobs/<jobId>        # Zustand + Quittung
curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{}' http://<fleet-host>:<port>/api/self/jobs/<jobId>/withdraw
```

**Eine MAIN gibt ihre EIGENE Vorschau über diese Tür an den Helfer** — `suite-offer` ist lane-only
(den Baum einer LANE ihres Programs bietet sie über `POST /api/self/lanes/:slot/suite-offer` an,
§suite-offer „Stellvertreter-Türen"), also
`{"cmd":"./e2e-isolated.sh","timeoutMs":2700000}` und danach eine `job`-Watch statt Polling
(§watch). Der Default von 15 min würgte einen vollen Lauf ab (gemessen 2 120 s,
`suite-modules.ts`); mehr als 2 700 000 kauft nichts, weil der Claim nach
`server.ts#HELPER_CLAIM_TIMEOUT_MS` (45 min) verfällt und ein späteres Verdikt dann abgelehnt wird.
**Ein voller Lauf passt seit 2026-09-26 nicht mehr hinein** (55–70 min, `docs/verify-tiering.md`
§14.0) — anders als die Lane-Vorschau wird ein Command-Job NICHT geteilt; für die volle Suite einer
MAIN ist das offen.
Ein Gate-Suite-Lauf geht genauso: `{"cmd":"./e2e-claude-gate.sh"}` oder
`{"cmd":"./e2e-clean-review.sh"}`.

**Nicht lane-only, und das ist eine Entscheidung, kein Versehen.** Die lane-only Routen sind es,
weil ihre Antwort außerhalb einer Lane undefiniert ist (`drift`, `gate`, `criterion`,
`verify-intent`, `suite-offer`, `wave/split`, `clarifications`, `notes` + `notes/:id/verdict`,
`harness-block`);
`tasks/:id/notes` ist nicht-lane-only, weil eine Lane die Zeile AUSFÜHRT, auf die sie gegründet
wurde — sie wählt nicht, wogegen die Zeilen gearbeitet werden, die ihre eigene MAIN freigibt;
`watch` ist nicht-lane-only, weil eine Lane, die auf eine Lane wartet, eine
Kopplung ist, die nur der Owner sichtbar machen kann. **Beides trifft hier nicht zu:** eine Lane, die
ihre eigene Suite auslagert, ist genau der Fall, den der Owner gewollt hat, und eine MAIN, die einen
Build auslagert, ist derselbe Akt mit anderem cwd. Beide übergeben ihren EIGENEN Baum und warten auf
ihre EIGENE Quittung — keine zweite Session ist beteiligt.

**Der Body ist die Perimeter, und er ist drei Felder breit.** Repo, Branch, cwd und Slot kommen aus
der Token-Zeile und können vom Aufrufer nie benannt werden.

- `cmd` (Pflicht) muss ein **exakter Schlüssel der Allowlist** sein (`server/types.ts`
  `HELPER_CMD_ALLOW`): `bun run build` · `bun test` · `bun run verify` · `./e2e-isolated.sh` ·
  `./e2e-security.sh` · `bun e2e/pins.ts` · `./e2e-claude-gate.sh` · `./e2e-clean-review.sh`. Der
  Wert des Eintrags ist die **argv** — der Helfer exec't sie direkt, es gibt auf dem Weg **kein
  `sh -c`**, kein Quoting, kein Glob, kein `&&`. Jede Suite, die `localProof.steps` empfehlen kann,
  ist ein Schlüssel (`e2e/pins.ts` §S10c hält das gegen `watchdog.sh#VERIFY_CMD`);
  `./e2e-claude-gate.sh` baut auf der anderen Maschine seinen `claude`-Stellvertreter selbst und
  braucht dort einen C-Compiler.
- **Ein `cmd`, das `claude`, `codex` oder `pi` als Token enthält, wird IMMER mit 400 abgewiesen** —
  vor der Allowlist und unabhängig von ihrem Inhalt (`./claude`, `/usr/bin/codex`, `bun claude`
  zählen alle). Ein Fleet, das eine Agenten-Harness an ein Helfer-Gerät posten kann, hätte
  Remote-Agent-Spawn als Nebenwirkung eines Build-Runners erfunden. Der 400 hinterlässt **keine
  Zeile**: die Verweigerung und die Abwesenheit von etwas Claimbarem sind eine Tatsache, nicht zwei.
- `timeoutMs` (optional, Default 900 000) in `[10 000, 3 600 000]`.
- `artifacts` (optional) sind **Globs relativ zum Klon**, max. 20, jeder relativ und ohne `..`. Der
  Helfer expandiert sie NACH dem Lauf, hasht bis zu 50 Dateien und schickt `{path, sha256, bytes}`.
  Eine leere Liste ist eine legitime Antwort (nichts angefragt, oder nichts getroffen) und nie ein
  Fehlschlag — getrennt wird das allein durch `exitCode`.

**Der Baum ist der ARBEITSBAUM**, genommen per `git stash create` wie beim `suite-offer`: uncommitted
Arbeit reist mit, untracked Dateien nicht (ihre Zahl steht als `untracked` auf dem Job).

**Der Job wird nur einem Gerät angeboten, dessen Heartbeat `daemonSha` trägt.** Das ist eine
Fähigkeits-Lesung, kein Versionsvergleich: ein Daemon, der seinen eigenen Baum misst, ist die
Generation, die auf `kind` verzweigt. Ein älterer würde `cfg.suiteCmd` auf einem Command-Job fahren —
ein Grün über ein Kommando, das niemand verlangt hat. Der Claim lehnt so ein Gerät zusätzlich mit 409
ab (die Job-Liste allein ist kein Tor).

Deckel: **3 offene Command-Jobs pro Session** (409), 20 settled Zeilen im Register.
**Eine Lane erhält das akzeptierte terminale Verdikt automatisch in ihre Pane**, green wie red
(auch ein vom Helfer gemeldetes `unknown`), ohne Watch und mit `receiverIdleSec: 0`. Der
Result-Handler verbraucht zuerst den Claim und erzeugt genau eine `command-job`-Zeile auf der
bestehenden FleetEvent-Rail; ein wiederholter Result-POST wird 409, ein späteres Watch-Abo erzeugt
keine zweite automatische Zeile. Die Zeile bindet Slot, `openedAt` und Session-Id der anbietenden
Occupation; eine Ersatz-Occupation erhält sie nicht. Die bestehenden Zustell-Gates und der
Zustell-Deckel gelten weiterhin; bei vollem Budget nennt `watch_skip` die Command-Job-Id und den Grund.
MAIN-Sessions nutzen weiterhin eine `job`-Watch. Die Quittung bleibt über die Lesetür verfügbar.
`GET /api/self/jobs/:id` antwortet der anbietenden Session und daneben genau einem Leser: der
aktuell gebundenen MAIN des Programs der anbietenden Lane, damit sie die Gate-Schritte ihrer Lane
selbst nachliest (Mangel 143). Dafür muss `slot` + `openedAt` des Jobs noch eine lebende
Lane-Belegung (kein Steward) nennen, deren `programId` eines der Programs ist, an das die MAIN mit
Slot UND `openedAt` gebunden ist (`server.ts#boundProgramForMain`); die MAIN selbst hat keinen
Worktree. Endet die Lane-Belegung, endet auch dieser Lesepfad. Die MAIN liest dieselbe
`server.ts#commandJobView` wie die Lane (`id`, `state`, `cmd`, `argv`, `timeoutMs`,
`artifactGlobs`, `branch`, `offeredAt`, `commitSha`, `treeSha`, `untracked`, `claim{name,claimedAt,expiresAt}`,
`result`, ggf. `land`; ohne `deviceId` und Bundle-Pfad); zurückziehen darf sie nicht (409). Jeder
andere Prinzipal — fremde MAIN, andere Lane, Steward — erhält 404, nie fremde Arbeit.
`POST /api/self/jobs/:id/withdraw` gilt für die anbietende Session (Slot und `openedAt`), Lane
oder MAIN. Ein offener Job wird `withdrawn`: 200 mit `{ok:true,job:{...},mayRunLocally:true}`;
er verschwindet aus der Helper-Liste und kann nicht mehr geclaimt werden. Ein geclaimter Job
antwortet 409 mit dem Namen des Helfers; nur `{"abandon":true}` beendet ihn als `abandoned`
mit derselben lokalen Erlaubnis. Eine fremde Session erhält 409 mit eigenem Grund, eine unbekannte
Id 404. Erst der 200 erlaubt einen lokalen Lauf desselben Kommandos.

## suite-offer — `POST/GET /api/self/suite-offer`, `POST /api/self/suite-offer/withdraw`

**Eine lane-only Route** (Scope-Regel wie `drift`/`gate`/`criterion`/`verify-intent`/`notes`: eine
Nicht-Lane bekommt 409 `not a lane — a suite offer hands over a lane's own working tree`, nie 401).
Sie bietet den eigenen `./e2e-isolated.sh`-VORSCHAULAUF dem Remote-Helfer-Portal an, statt den
einen Suite-Mutex dieser Maschine dafür zu halten. Anlass und Messungen:
`docs/attic/helper-lane-suiten-entwurf-2026-08-26.md`.

```
curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  http://<fleet-host>:<port>/api/self/suite-offer
curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"modules":["lane-suite","security"]}' \
  http://<fleet-host>:<port>/api/self/suite-offer          # eingeengte Vorschau
curl -s -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  http://<fleet-host>:<port>/api/self/suite-offer          # Zustand + Verdikt
curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{}' http://<fleet-host>:<port>/api/self/suite-offer/withdraw
```

**Der Body des Angebots liest `modules` und `owedReason`** — dieselbe Bauart wie
`POST /api/self/tasks/:id/release`: Repo, Branch, cwd und Slot kommen aus der Token-Zeile, das
Kommando ist `./e2e-isolated.sh` fest. Kein Feld kann nominieren, WELCHER Baum gebündelt wird.
`withdraw` liest genau ein Feld, `abandon`.

**Nur eine geschuldete Vorschau wird angeboten.** `server.ts#laneSuiteOfferDoor` liest vor
jedem eigenen Lane-POST `server.ts#laneLocalProof` (committed Diff, `verify-proportion.ts#localProofFor`).
`localProof.isolatedPreview:false` antwortet **409** mit `error: "preview not owed — do not offer
it or run it locally; a card VERIFY cannot make it owed"`. Kein `offer:null`, keine lokale
Ausweich-Erlaubnis. Bei `"self-assess"` muss der Body `owedReason` aus der geschlossenen Liste
`server.ts#PREVIEW_OWED_REASONS` tragen: `e2e-lifecycle` (e2e/-Lebenszyklus), `suite-wrapper`
(Suite-Wrapper), `merge-land-path` (Merge-/Land-Pfad), `asserted-contract` (Aussage, die ein Check
behauptet). Ohne passenden Grund: **400** mit `error: "self-assess preview requires owedReason:
e2e-lifecycle, suite-wrapper, merge-land-path, asserted-contract"`. Bei `true` braucht es keinen
Grund; Angebot, Modulfilter und Helfer-Fallback bleiben gleich. Ein unbekannter localProof
antwortet **409** `preview obligation unknown — read localProof before offering or running locally`.
GET/withdraw lesen bestehende Angebote weiterhin; Stellvertreter-Tueren und MAIN-Command-Jobs
sind davon unberuehrt.
`card-extract.ts#validateCard` verweigert im Fleet-Repo VERIFY-Zeilen, die eine Vorschau ohne Bezug auf
`isolatedPreview` verlangen; `localProof.steps`, "geschuldet", "owed" und ein Owner-Verlangen
allein sind keine Bedingung fuer die Vorschau. Fremde Repos behalten ihren eigenen Verify-Vertrag;
ein konfigurierter oder wortgetreu uebernommener Repo-Befehl wird nicht mit diesem Fleet-Lint geprueft.

**`modules` (optional, seit 2026-09-28) — die EINGEENGTE Vorschau.** Genau das, was
`/api/self/gate` als `localProof.modules` empfiehlt: `FLEET_E2E_MODULES=<m> ./e2e-isolated.sh`,
jetzt auch auf dem Helfer. Ein Array bekannter Check-Modulnamen aus `suite-modules.ts`; die Tür
prüft es mit derselben Entscheidung, die der Runner drüben fährt (`suite-modules.ts#moduleListFrom`
→ `#selectModules`), VOR dem `existing`-Zweig und bevor eine Zeile entsteht. Ein Nicht-Array, eine
leere Liste oder ein unbekannter Name → **400** mit Feldname und Modulname, keine Zeile. Das Angebot
trägt die Liste dedupliziert in Runner-Reihenfolge. Ohne `modules` — auch ein POST ganz ohne
JSON-Body — ist es der volle Lauf wie bisher. Den passenden Body serviert `/api/self/gate` fertig
als `localProof.offerBody` (§gate).

- **Nur ein Daemon, der es kann, sieht den Job.** Ein eingeengter Job wird ausschließlich einem
  Gerät gelistet, gegeben und geweckt, dessen letzter Heartbeat `features:["lane-suite-modules"]`
  trug (`helper-daemon/daemon.ts#DAEMON_FEATURES`, aus dem Daemon-CODE, keine Config-Zeile) — die
  Bauart des `audit-shard`-Guards. Ein älterer Daemon führe `cfg.suiteCmd` blank, also die VOLLE
  Suite, und legte sie als Antwort auf die eingeengte Frage ab; er bekommt den Job nie (Liste) und
  der Claim per id ist **409** mit Begründung. Der Daemon setzt aus dem Job genau
  `FLEET_E2E_MODULES` (`#modulesEnv`) und sonst nichts.
- **Kein eingeengtes Angebot ohne Abnehmer.** Ist ein Helfer online, aber keiner mit dem Feature
  (`helper.takesModules === false`), antwortet der POST **200** mit `{"offer": null, "reason":
  "no helper online takes a narrowed preview"}` — dieselbe Form wie „no helper online". Dann die
  Vorschau lokal fahren oder den vollen Lauf anbieten.
- Ein `existing`-Angebot kommt zurück, WIE ES IST: `offer.modules` zeigt, auf welchen Lauf die Lane
  wartet.

**Ein offenes Angebot pro Slot.** Ein zweites POST gibt das bestehende zurück (`existing: true`),
das Muster von `createWatchForSlot`.

**KEIN ANGEBOT OHNE HELFER.** Ist beim POST kein Gerät online (`helper.online === false`, dieselbe
Lesung wie in `/api/self/gate`), antwortet die Tür **200** mit `{"offer": null, "reason": "no helper
online", "helper": {...}}` und mintet nichts. Vorher bekam eine Lane in einer Flotte, in der nichts
schlug, ein offenes Job-Objekt und wartete danach `SUITE_OFFER_WAIT_FREE_MS` (180 s) auf einen
Claim, der nicht kommen konnte — die Regel „biete den Lauf an, WENN ein Helfer-Gerät online ist"
war von innen nicht prüfbar. Sie ist es jetzt, in einem Roundtrip. Zwei Feinheiten, beide Absicht:

- **200, kein 4xx** — es ist nichts schiefgegangen, und ein Fehlerstatus schickte die Lane auf die
  Suche nach einem Defekt.
- **Die Reihenfolge:** der `existing`-Zweig läuft ZUERST und unbedingt. Eine Lane muss ihr eigenes
  offenes Angebot immer wiederfinden, und ein Helfer, der nach dem Mint verstummt, mintet es nicht
  zurück. Die Sperre steht vor dem MINTEN und vor nichts sonst. Ein schlagendes, aber `quiet`
  gemeldetes Gerät bekommt das Angebot weiterhin — `quiet` ist ein Zustand, den sein nächster
  Herzschlag verlassen kann; `helper.mode` reist mit, damit die Lane das selbst lesen kann.

**Was der Server aufnimmt, und wann.** Erst beim CLAIM, in `buildLaneSuiteBundle`: `git stash
create` (leer bei sauberem Baum ⇒ `HEAD`) → transientes `refs/heads/fleet-suite/<jobId>` →
`git bundle create` → `finally` `update-ref -d`. Der Stash-STACK bleibt unberührt (gemessen 0/0),
was der Grund ist, dass das trotz des `git stash`-Verbots in `CLAUDE.md` zulässig ist. **Untracked
Dateien reisen NICHT mit**; ihre Zahl steht als `untracked` im Job, damit ein grünes Verdikt nicht
über einen anderen Baum spricht als die Lane meint.

**Antwortfelder von `GET`:**

- `offer` — `null`, wenn diese Lane noch nie eines gemacht hat, sonst:
  `id` · `state` (`open|claimed|reported|withdrawn|abandoned|lapsed|reaped`) · `branch` ·
  `offeredAt` · `modules` (NUR auf einem eingeengten Angebot; ein volles behält seinen
  geschlossenen Schlüsselsatz) · `commitSha` · `treeSha` · `untracked` ·
  `claim{name,claimedAt,expiresAt}` · `result` (auf einem eingeengten Angebot ein Verdikt über
  GENAU diese Module). Ein abgelaufener Claim liest sich sofort als `lapsed`, ohne auf den Sweep zu warten;
  hat der Sweep ihn schon gebucht, trägt das `lapsed`-Angebot auch schon sein Verdikt (s.u.).
- `result` (bei `state:"reported"`, und seit dem 2026-09-19 auch bei `state:"lapsed"`) —
  `exitCode` · `result` (`green|red|unknown`) · `reason` (nur bei `unknown`) · `tail` (4096 B gedeckelt) ·
  `trail` · `checks{ran,failed}` (`null` = nicht zählbar, nie eine erfundene Null) · **`fails[]`** ·
  **`remote{name,claimedAt,reportedAt}`** · `treeSha` · `ms`.
  `remote` trägt zusätzlich `reason`/`timeoutMs`, wenn die andere Maschine sagen konnte, WARUM sie
  nichts gemessen hat: geschlossene Menge `timeout|could-not-start` (`server.ts#helperNoMeasureOf`).
  Nicht zu verwechseln mit dem `reason` eine Ebene darüber — das ist die Klassifikation DIESES
  Servers aus dem Exit-Code, und für einen abgewürgten Lauf leitet sie gar nichts ab: ein Timeout
  kommt als `exitCode: null` an, Byte für Byte wie „hat keinen Code geschickt". `could-not-start`
  wird hier aus 126/127 abgeleitet, nur `timeout` reist über das Netz; ein Code, den dieser Server
  nicht lesen kann, wird VERWORFEN (Feld fehlt), nie mit 400 quittiert — sonst wäre das Verdikt
  eines neueren Daemons Geisel einer Anmerkung.
- `fails[]` — **WELCHE Checks gefallen sind, beim Namen.** Zwei Quellen, in dieser Reihenfolge und
  nie vermischt: was der DAEMON aus dem VOLLSTÄNDIGEN Log und, wo der Lauf eines schrieb, aus dem
  Per-Check-Trail las (`helper-daemon/daemon.ts#failNamesOf`) — sonst der `tail`, durch denselben
  Parser, den auch der lokale Audit-Pfad fährt (`server.ts#localFailNames`). Die zweite Quelle ist
  der Grund, dass auch ein per Hand getippter Portal-Report (`src/helper.ts#doReport` schickt kein
  `fails`) und ein Daemon von vor dem 2026-09-01 Namen liefern. Deckel 50 Namen à 300 Zeichen
  (`server.ts#helperFailNames`), Detail-Suffix `  (…)` abgeschnitten. **LEER ist eine Messung, keine
  Lücke:** ein grüner Lauf nennt keinen, und was grün oder rot sagt, ist `result` — nie diese Liste.
  Warum es das Feld gibt: der `tail` ist 4096 B, und ein echter `./e2e-isolated.sh` ENDET in seinen
  Trail-Checks, die FAIL-Zeilen liegen also hunderte Kilobytes darüber. Gemessen am 2026-09-05 an
  einer Workhorse-Vorschau: rot 1/3717 nach 27 min, welcher Check nicht feststellbar — die Lane fuhr
  die ganze Suite lokal nach, das Angebot kostete genau den Lauf, den es sparen sollte.
- `remote.artifact{bytes,sha256,url}` — die ganze `suite.log`, die der Helfer NACH dem Verdikt
  hochgeladen hat; **seit dem 2026-09-06 auch für eine VORSCHAU** und nicht mehr nur für eine
  Audit-Zeile (der Uploader hing an `auditAt`, dem Schlüssel, den nur die Audit-Quittung trägt;
  jede Quittung antwortet jetzt zusätzlich mit `artifactAt`, und der Daemon liest
  `artifactAt ?? auditAt`). **Sie steht nicht IN der Zeile auf Platte**: die Audit-Datei ist
  append-only, ein Vorschau-Verdikt lebt im Job, und der Fakt trifft später ein. Sie liegt auf einer
  SEITEN-SCHIENE (`helper-artifacts.jsonl`, Schlüssel `rowAt` = das `at` der Audit-Zeile bzw.
  `remote.reportedAt` der Vorschau; Zeilen von vor der Umbenennung tragen `auditAt` und werden
  weiter darunter gelesen) und wird an jeder Lesefläche auf die Zeile GEJOINT — dasselbe Muster wie
  `adjudication`, kopiert statt neu erfunden. Konsequenz, die das Muster kauft: ein Upload kann `result` nicht bewegen, weil
  der Schreiber die Audit-Datei gar nicht anfasst. Fehlt das Feld, ist keine Log-Datei angekommen —
  das ist eine andere Aussage als „der Lauf hat keine erzeugt", und keine wird als die andere
  gezeichnet. Die Bytes selbst holt `GET /api/post-land-audits/artifact?at=<n>` (Owner-Route; 410,
  wenn die Retention die Bytes weggeräumt hat und nur die Schienen-Zeile sie noch erinnert). Der
  Routenname bleibt auch für eine Vorschau der post-land-Name: es ist die EINE Route, die diese
  Bytes ausliefert, und eine zweite Fläche für dieselbe Datei wäre teurer als ein schiefer Pfad.
  **Eine Lane liest also Id und Größe, die Bytes holt der Owner.**
- `waitPolicy{freeMs,heldMs,unclaimedMs,saturatedUntil,reason}` — die Wartezahlen aus
  `SUITE_OFFER_WAIT_FREE_MS` / `SUITE_OFFER_WAIT_HELD_MS`, damit die Lane sie nicht aus dem
  Gedächtnis zitiert, und seit 2026-09-13 an GET **und** beiden POST-Antworten. `unclaimedMs` ist,
  wie lange ein UNGECLAIMTES Angebot wirklich zu warten lohnt: `freeMs`, außer jeder claim-fähige
  Helfer ist voll (`server.ts#helperSaturation`) — dann bis zum frühesten bekannten Claim-Ende plus
  Puffer ab `offeredAt`, nie unter `freeMs`, nie über `FLEET_VERIFY_WAIT_MS`; `saturatedUntil`
  (epoch ms) und `reason` („helper saturated until ~HH:MM") stehen dann daneben, sonst `null`.
  **Ein Helfer, der seinen Daemon aktualisiert, gilt als voll** (`server.ts#helperUpdateBlocks`,
  der Spiegel von `helper-daemon/daemon.ts#jobsToStart`): ein gelistetes Update (offen, oder
  geclaimt, solange sein Beat Arbeit zählt) haelt bis zum SPAETESTEN Claim-Ende dieser Maschine
  — sie laeuft erst leer, dann tauscht sie —, und `reason` haengt „— <name> is updating its daemon
  and takes no suite before then" an. Kein Update-Halt sind: ein gemeldetes Update, ein
  abgelaufener Claim, ein geclaimtes Update neben einem Beat mit `running: 0` (der tote
  Vorgaenger, dessen Daemon wieder Jobs nimmt) und das Update einer Maschine, die kein
  Claim-Kandidat ist (`quiet`, Owner-`off`, kein frischer Beat). Die Frist bleibt
  `FLEET_VERIFY_WAIT_MS`. Ein Post-Land-Audit liest diese Saettigung nicht: auf einer
  Helfer-Installation wartet es seit `eaef9c74` ohnehin auf den Helfer (`AUDIT_HELPER_ONLY`).
- `helper{online,name,mode,lastSeenAgeMs,takesModules}` — dieselbe Präsenz-Lesung wie in `/api/self/gate`, und
  sie reist an JEDER Antwort dieser Tür mit (GET, `existing`, frisch gemintet, abgelehnt), damit
  eine Lane nicht in derselben Sekunde hier „online" lesen und dort abgelehnt werden kann.
- `suiteLock` — dieselbe Sicht wie in `/api/self/gate`: `null` frei, sonst `state`
  `held|overdue|stale|parked|unknown` plus `pid`, `alive`, `identityProven`,
  `birth{stored,current,state}`, `acquiredAt`, `ageMs`/legacy `heldMs`, `nextAction`, `reason`
  und `effect`. `held`/`overdue` setzen eine live PID und einen passenden Prozess-Geburtsabdruck
  voraus; eine live PID mit abweichendem Abdruck ist `stale` und reapbar, eine live PID mit fehlendem
  oder unmessbarem Abdruck ist `unknown` und wird nicht automatisch gereapt.

**Die Ablehnungen von `withdraw`:**

- kein offenes Angebot → **404** `no open suite offer on this lane`.
- Angebot offen → **200**, `mayRunLocally: true`, `state: "withdrawn"`. **Diese 200 IST die
  Erlaubnis, lokal zu fahren** — es gibt keine andere.
- Angebot LIVE GECLAIMT, ohne `abandon` → **409**, mit Gerätename und Ablaufzeit. Eine 200 dort
  würde den zweiten Lauf autorisieren, und genau das ist die Invariante des Portals.
- Angebot live geclaimt, `{"abandon": true}` → **200**, `state: "abandoned"`. Bewusster Ausweg,
  damit ein stummer Helfer die Lane nicht verklemmt; ein danach eintreffendes Verdikt wird mit
  409 abgelehnt. Kosten: die Zeit des Helfers — keine Korrektheitsverletzung, weil nichts gegated.
- Ein ABGELAUFENER Claim zählt überall als abwesend, hier auch: er kann eine Lane nicht 45 min
  festhalten.

**Auf der Portal-Seite** erscheint das Angebot in derselben Liste wie ein Audit-Job, unterschieden
durch `kind: "lane-suite"`, mit `covers: 0` und `localRunning: false` (nichts auf dieser Maschine
draint eine Vorschau). Der Helfer klont mit **`git clone -b <branch>`** — ohne `-b` entsteht KEIN
Arbeitsbaum und keine Meldung, die das sagt.

**Was ein Remote-Verdikt NICHT ist:** eine Messung dieser Maschine. Exit-Code und Tail tippt ein
Mensch ein (`src/helper.ts#doReport` prüft nur `/^-?\d+$/`). Deshalb trägt jedes Verdikt `remote{}`
und `treeSha`, und deshalb steht in einem Lane-Report nie „`./e2e-isolated.sh` grün" ohne Zusatz.

**Kein Ledger.** Ein Lane-Ergebnis geht NICHT nach `post-land-audits.jsonl`: dessen Joins laufen
über `mainSha`/`covers[].mainAfter`, die eine Vorschau beide nicht hat — eine Zeile dort würde die
Fragen von Tier 2 nicht scheitern lassen, sondern still falsch beantworten. Das Verdikt lebt im
Job-Datensatz (`laneSuiteJobs`, in `fleet.json` persistiert wie die Claims, weil das Deploy-Ritual
hier land-dann-`kill-session -t srv` ist).

**DAS ERGEBNIS KOMMT IN DEINE PANE — NICHT POLLEN.** Seit dem Schnitt dieser Zeile mintet der
Server beim TERMINALEN Ausgang eines Angebots (`server.ts#mintLaneSuiteEvents`, gerufen aus dem
einen Schreiber eines Verdikts, `reportLaneSuite`) ein Event an die anbietende Lane, **grün wie
rot**, über dieselbe Zustellung, über die ein Lane-Watch feuert. Es trägt Job-Id, `result`,
`exitCode`, eine STICHPROBE der Fail-Namen (`fails`, 3 × 120 Zeichen) samt `failCount` — der
WAHREN Zahl — und die LETZTE Ausgabezeile, plus den Satz, dass der Volltext auf
`GET /api/self/suite-offer` liegt; eine Pane ist der falsche Ort für einen Suite-Tail. **Die
Stichprobe ist klein, weil die Zeile die heiße Schleife mitfährt:** ein FleetEvent reist über
`/api/sessions`, das jeder offene Tab alle 2 s pollt, unter einem GEMESSENEN Budget von 14 KiB mit
rund 1 300 B Luft (`e2e/tasks.ts`, `docs/data-saver.md` §1) — die erste Fassung trug 20 Namen à 200
Zeichen, also 4 KB pro roter Zeile und damit das Budget dreifach gesprengt bei einem einzigen Rot.
`failCount` ist das, was die Kürzung ehrlich macht: „12 failure(s), 3 named here … (the rest are on
the job)" sagt etwas, das eine still abgeschnittene Liste nicht sagt. Zwei Eigenschaften, beide
gemessen erkauft:

- **`idleSec: 0`.** Der Default 60 s stellt einer ARBEITENDEN Session nie zu (gemessen 2026-09-07,
  Slot 10: zwei Lane-Watches starben `subject-gone`, ein Merge-Watch blieb `pending`). Eine Lane,
  die ihr Angebot gemacht hat und weiterarbeitet, wartet nicht auf Ruhe.
- **`watchId: null`, kein Abo.** Eine Lane DARF nicht abonnieren (`/api/self/watch` antwortet ihr
  409), und genau das war die Lücke: sie pollte `GET /api/self/suite-offer` Zug für Zug, zum Preis
  ihres vollen Kontexts pro Poll (gemessen 2026-09-12 an Slot 4, „gefühlt in jeder zweiten Lane").
  Der Deckel ist deshalb nicht der Watch-Deckel, sondern `slotDeliveryBudget` direkt an der
  Mint-Stelle; ist er voll, sagt es die Trail-Zeile `lane_suite_event_skipped`.
- **Der Deckel der Owner-Zeilen ist der EIGENE** (`LANE_SUITE_RED_INBOX_MAX`, 20), nicht der
  geteilte `FLEET_EVENT_MAX_OPEN_PER_SLOT` (5) der Report-Tür. Geteilt wäre er in genau der
  Richtung falsch, die zählt: fünf ungelesene fleet-reports hätten jedes danach gemeldete Rot
  stillgelegt — die Unsichtbarkeit wäre über den Rückstand eines FREMDEN Kanals zurückgekommen.
  Ein Rot wird nur von anderen ungelesenen ROTS verdrängt, und die Trail-Zeile benennt diesen
  einen Fall.

**Zugestellt wird nur an DIESELBE Belegung** (`slot` + `openedAt` des Angebots) — mit EINER
Ausnahme, die dieselbe Lane ist: **ein Staffelstab trägt das Angebot mit.** Läuft auf dem Angebot
noch ein Claim (oder es ist offen) und die Lane übergibt per `POST /api/self/succeed`, schreibt
`server.ts#succeedLane` die `openedAt` des offenen/geclaimten Angebots auf die Nachfolgerin um —
dieselbe Lane, derselbe Branch, dieselbe Arbeit. Die Nachfolgerin sieht es auf ihrem eigenen
`GET /api/self/suite-offer` und bekommt das Verdikt in ihre Pane; der Sweep reapt es nicht mehr
weg, und der Helfer liest den Job weiter auf seiner Liste (gemessen am 2026-09-18, Job
`f5f181f6433f`: ohne den Umzug reapt der Sweep den laufenden Job bei der Nachfolge, der Daemon
zog sich drei Minuten hinein still zurück — "ended by withdrawal after 168s — nothing reported"
—, die Nachfolgerin las `offer: null`, und NIEMAND bekam je ein Verdikt; die Lane wartete 1 h 38
min). Abgelaufene (settled) Angebote reisen NICHT mit: ihr Verdikt gehört der Belegung, die es
gelesen hat, und der Handoff-Report ist da, wo dieses Wissen reist. Für eine FREMDE Session gilt
die alte Regel unverändert: trägt der Slot eine andere Belegung ohne Staffelstab, verfällt die
Zustellung mit einer benannten Trail-Zeile — ein Verdikt über einen Baum, den diese Session nie
übergeben hat, wäre schlimmer als keines. Und ein Angebot, dessen Lane wirklich weg ist (gelandet,
getötet, ohne Nachfolge), reapt `expireHelperClaims` schon bevor ein Verdikt angenommen werden
kann (dann **409** `no live claim for this preview`).

**STIRBT DER RUNNER, ENDET DAS WARTEN — TERMINAL, NIE GRÜN, NIE STILL.** Überschreitet ein Claim
seine benannte Frist (`claim.expiresAt`, abgeleitet aus dem bestehenden Arbeitsbudget
`FLEET_HELPER_CLAIM_TIMEOUT_MS` — keine neue Zahl), ohne dass ein Ergebnis kam, Buchung im Sweep
(`expireHelperClaims`): das Angebot wird `lapsed` UND trägt jetzt ein Verdikt — `result:
"unknown"`, `exitCode: null`, `remote.reason: "timeout"`, `remote.timeoutMs` = die Frist selbst,
`remote.name` = der Helfer, der es hielt. Dieselbe Mint-Stelle wie bei grün/rot legt die Pane-Zeile
an die anbietende Lane (`receiverIdleSec: 0`, eine Tick-Latenz durch die Queue), und der
Pane-Hinweis sagt `NO VERDICT — nothing was measured; the offer no longer binds this tree` — nie
`no failures`, das würde in genau der Pane grün lesen, die jetzt entscheiden muss. Es läuft nichts
von selbst neu: kein Auto-Rerun, keine Owner-Zeile (die gibt es nur für Rot), das Angebot ist
terminal und bindet den Baum nicht mehr — die Lane entscheidet (lokal fahren, neu anbieten oder
liegen lassen). Ein später eintreffendes Verdikt des verlorenen Runners wird mit **409**
`no live claim for this preview` abgelehnt; das gesettlte `unknown` bleibt die eine Wahrheit über
diesen Baum. Beweis: `e2e/helper-portal.ts` (K12) in `./e2e-postland-audit.sh`.

**DIE VOLLE VORSCHAU LÄUFT GETEILT (seit 2026-10-02).** Ein voller `./e2e-isolated.sh` dauert 55–70 min,
eine Claim-Frist 45 min — jede volle Vorschau über den Helfer verfiel deshalb als `unknown`
(gemessen: Lanes 24 und 19, Claims nach 2 702 s / 2 708 s verfallen; Zahlen in
`docs/verify-tiering.md` §14.0). Ein Angebot OHNE `modules` wird darum beim Prägen in
`FLEET_AUDIT_SHARDS` Shard-Jobs geteilt (`server.ts#laneSuiteShardCount`), sofern die Zahl > 1 ist
und ein Gerät schlägt, das `audit-shard` erklärt — sonst bleibt es ganz, wie bisher. Was die Lane
davon sieht:

- `offer.shards[]` (nur auf einem geteilten Angebot; ein ganzes behält seine geschlossene
  Schlüsselmenge): je Shard `k`, `n`, `jobId`, `state` (`open` · `claimed` · `reported` · `lapsed`
  · `unclaimed` · `sibling`) und nach dem Bericht dessen Kurzverdikt samt eigenem `artifact`.
- `offer.state` bleibt `claimed`, solange der Lauf jemandes ist — auch zwischen zwei Shard-Claims.
  `offer.claim` nennt den ältesten live beanspruchten Shard; `withdraw` ohne `abandon` ist 409,
  solange einer live beansprucht ist.
- `offer.result` ist EIN Verdikt, geschrieben wenn der letzte Shard terminal ist: grün nur, wenn
  alle grün meldeten; rot, wenn einer rot meldete; sonst `unknown` mit jedem nicht-grünen Shard
  beim Namen (ein verfallener Shard: `state: "lapsed"`, `remote.reason: "timeout"`). `checks` ist
  die Summe. Die Pane-Zeile kommt einmal, auf der Eltern-Job-ID.
- Jeder Shard hat seine EIGENE Claim-Frist; die ganze Vorschau darf länger dauern als eine Frist.
  Unbeanspruchte Shards haben ab dem ersten Claim eine Frist lang Zeit, dann schließen sie.

Auf dem Portal erscheint ein geteiltes Angebot als n Jobs `kind: "lane-suite"` mit `shard: "k/n"` —
nur für ein Gerät mit `audit-shard`; die Eltern-ID ist nicht beanspruchbar (409). Der Daemon braucht
dafür nichts Neues (`helper-daemon/daemon.ts#shardEnv` gilt für jede Nicht-Command-Claim). Beweis:
`e2e/lane-suite.ts` (LS.shard) in `./e2e-isolated.sh`.

**UND EIN ROTES VERDIKT BEKOMMT EINEN ZWEITEN EMPFÄNGER: den Owner.** Dieselbe Mint-Stelle legt
für `result: "red"` zusätzlich eine Zeile in den **Owner-Posteingang** (`receiverSlot: null`,
`delivery: "inbox"`). Der Grund ist gemessen: am 2026-09-11 endeten zwei rote Vorschauläufe
(`968a80797a57`, `4b5599e7c78c`) als Job-Zeile in `fleet.json` — und weiter nichts. Kein
Board-Element liest `laneSuiteJobs`, `POST /api/post-land-audits/adjudicate` erreicht einen JOB
nicht, und ein Watch kann darauf nicht feuern. Der einzige Kanal war, dass die Lane das Rot selbst
in ihren Report schrieb; der erste der beiden lag zwei Stunden unbesehen. **Die Owner-Zeile hängt
an keiner Lane:** sie hat keinen Occupant, den ein Recycling entwerten könnte, `inbox` ist kein
`pending`-Zustand (der Transport-Tick fasst sie nie an), und offene Zeilen werden nie geprunt.
**Ein grünes Verdikt legt keine an** — sonst wäre die Liste in einer Woche Rauschen.

**DER EMPFÄNGER EINES ROTS WIRD VORHER AUFGE LÖST, weiteste zuerst: das Program der Lane.** Eine
Lane, die zu einem Coordinator gehört, parkt ihr Rot nicht beim Owner — dieselbe Regel, mit der
die Report-Tür einer Zeile mit Program-Bindung den Owner-Inbox-Fallback verweigert. Gelesen wird
das Program aus der LEBENDEN Belegung, solange es sie gibt, und aus der beim Angebot
mitgeschriebenen `programId` des Jobs, wenn nicht mehr (die Slot-Zeile nullt das Feld beim
Abbau; die Kopie im Job ist die, die die Lane überlebt). Ist das Program aktiv und seine MAIN
lebendig, geht das Rot als Pane-Zeile DORT hin (Budget wie immer, `slotDeliveryBudget`) — nie
doch auch zum Owner. Fällt die Auflösung dagegen auf `niemand` zurück, entscheidet die
Lane-Lage: lebt die Lane noch, gilt die Owner-Zeile wie oben; **ist auch sie weg (keine lebende
Belegung, kein Worktree), wird die Zeile GESCHLOSSEN gemintet** — `subject-gone`, nie
zugestellbar, nie ackbar, verprunbar wie jede fertige Zeile, mit dem benannten Grund „lane gone“
in der Trail-Zeile (`lane_suite_event`). Das gemessene Abräumfenster dafür ist eng
(`expireHelperClaims` reapt das Angebot einer toten Lane schon vor dem Verdikt, und der Test
(LS.9b) hält diese 409 fest) — die Zweig ist die Absicherung genau dazwischen. Der Lastträger
für den gemessenen Stapel ist der Sweep, der nächste Absatz.

**Lesen und quittieren, ohne die Lane:**

```
curl -s -H "x-fleet-token: $FLEET_TOKEN" http://<fleet-host>:<port>/api/lane-suite/reds
curl -s -X POST -H "x-fleet-token: $FLEET_TOKEN" \
  http://<fleet-host>:<port>/api/events/<eventId>/ack
```

`GET /api/lane-suite/reds` (Owner-Route) nennt die OFFENEN roten Vorschauen: `eventId` · `jobId` ·
`at` · `status` · `branch` · `result` · `exitCode` · `fails[]` (Stichprobe) · `failCount` ·
`tail` · `job{…}` · `door`.
Autorität ist die Posteingangs-Zeile, nicht `laneSuiteJobs`: die Map ist auf `LANE_SUITE_KEEP` (20)
gedeckelte Angebote begrenzt, eine offene Zeile dagegen wird nicht geprunt — `job: null` heißt
also „die Job-Zeile ist verdrängt", nie „es gibt kein Rot“. Quittiert wird durch dieselbe Tür wie
jede andere Posteingangs-Zeile, `POST /api/events/:id/ack`. **Das Quittieren ist ein „jemand hat
hingesehen", kein Urteil:** eine Vorschau gated nichts, sie wird durch diese Schiene nicht zum
Gate, und es gibt dafür keinen `verdict`-Parameter wie bei der Audit-Adjudikation.

**STIRBT DIE LANE, SCHLIESST DIE OFFENE ZEILE SICH SELBST.** Eine offene Owner-Zeile wird nie
zugestellt und von keiner Session geackt — ihr einziger Lebenszyklus war bis zum 2026-09-22 ein
menschlicher Ack, und der gemessene Stapel war genau das: 16 offene rote Vorschauen, deren Lanes
alle längst weg waren. Der Subject-Sweep (`server.ts#markFleetEventsSubjectGone`, gerufen aus dem
Abbau und dem Transport-Tick) schließt jetzt auch sie: eine offene Owner-Zeile von `lane-suite`
oder `harness-block`, deren Belegung weg ist (keine Slot-Zeile mit gleicher `openedAt` und
Worktree), wird `subject-gone` — terminal, nie acknowledged, mit „lane gone“ in der Trail-Zeile.
Ein Job, dessen Zeile aus `LANE_SUITE_KEEP` verdrängt wurde, hält den Sweep an: verlorener Join
ist `unknown`, nie `gone`.

**Was KEINE solche Zeile erzeugt** (die Gegenprobe gegen Lärm): `withdrawn` · `abandoned` ·
`lapsed` · `reaped`. Keiner dieser Ausgänge schreibt je ein `result`, und die Mint-Stelle ist aus
genau einem Aufrufer erreichbar — die Abwesenheit ist strukturell, kein Filter, den jemand
mitpflegen muss.

### Stellvertreter-Türen — der Owner und die Program-MAIN bieten den Baum einer LEBENDEN Lane an (seit 2026-09-29)

Anlass (Owner 2026-09-29): neun lokale e2e-Läufe standen bis zu 2 h vor dem Mutex dieser Maschine,
während der Workhorse leer war. Zwei Fälle hatten keine Tür: eine Lane, deren Harness kein
Kontingent mehr hat, kann nicht selbst anbieten, und eine MAIN, die den Baum ihrer Lane vor dem Land
messen will, konnte über `jobs` nur ihren EIGENEN Baum weitergeben. Zwei Türen schließen das:

```
curl -s -X POST -H "Authorization: Bearer <owner-token>" -H 'content-type: application/json' \
  -d '{"modules":["lane-suite"]}' http://<fleet-host>:<port>/api/slots/<lane-slot>/suite-offer
curl -s -X POST -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{}' http://<fleet-host>:<port>/api/self/lanes/<lane-slot>/suite-offer
curl -s -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) \
  http://<fleet-host>:<port>/api/self/lanes/<lane-slot>/suite-offer      # Zustand + Verdikt
```

- **Eine Anlage, drei Türen.** Beide rufen dieselbe Funktion wie die Lane-Tür
  (`server.ts#laneSuiteOfferDoor`): Slot und `slotOpenedAt` der Lane, Repo und Branch aus ihrem
  `worktree`, der Baum aus ihrem `cwd`, `modules` als einziges Body-Feld mit derselben Prüfung
  (`suite-modules.ts#moduleListFrom`, unbekannter Name → **400**). Kein neuer Job-Typ, kein Feld
  nominiert einen Baum. Die Tür steht nur im Audit-Trail (`offered by owner` /
  `offered by MAIN slot N of <program>`), nicht auf dem Job — der Job gehört der Lane.
- **Das Verdikt ist das der Lane.** Es landet auf ihrem Job und in ihrer Pane wie bei einem eigenen
  Angebot; die Lane liest es auf `GET /api/self/suite-offer`, der Owner auf
  `GET /api/slots/:id/suite-offer`, die MAIN auf `GET /api/self/lanes/:slot/suite-offer` (eine
  Self-Credential passiert das Owner-Gate nicht, daher die GET-Hälfte der MAIN-Tür). Solange das
  Angebot offen oder geclaimt ist, bindet es die Lane wie ihr eigenes: kein lokaler Lauf, Rückzug
  über ihre `withdraw`-Tür.
- **Ein offenes Angebot pro Slot, nicht pro Tür.** Ein zweites POST — auf welcher der drei Türen
  auch immer — gibt das bestehende mit `existing: true` zurück.
- **Ablehnungen, alle 409 mit Satz:** ein Slot ohne lebende Lane (kein `worktree`, kein `cwd`, der
  Steward) auf beiden Türen; auf der MAIN-Tür zuerst eine LANE als Aufruferin (auch für ihren eigenen
  Slot — die eigene Tür ist `/api/self/suite-offer`), dann eine Session ohne Program-Bindung
  (`server.ts#boundProgramForMain`, dessen Wortlaut), dann eine Lane, deren `programId` nicht eines
  der Programs der MAIN ist. Ein unbekannter Slot ist **404**. Belegt in `e2e/lane-suite.ts` (LS.12).


## fleet-report — `POST /api/self/fleet-report`, `GET /api/self/fleet-report`

**Der Rückweg einer arbeitenden Lane — und die einzige Tür, durch die ihr Ergebnis die Pane
verlässt.** Gemessener Anlass:
`docs/messungen/2026-08-23-rootcause-lane-ohne-commit-und-report.md`. Jeder *mutierende* Gründungsbrief endet seit dem Return-Path-Schnitt mit derselben
deterministischen Fußzeile (`LANE_EXIT_FOOTER` in `server.ts`, an der EINEN Zusammenbaunaht in
`briefAndSend`), die drei Akte benennt: **committen → einen getypten Report filen → idle gehen.**
Eine Clarify-Lane ist ausgenommen — sie soll STOPPEN, nicht fertig werden.

```
curl -s -X POST http://<fleet-host>:<port>/api/self/fleet-report \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"status":"complete","text":"<Zusammenfassung + zitiertes Verifikationsergebnis>"}'
```

- **Der Body trägt GENAU zwei Felder**, `status` und `text`; jedes weitere ist 400
  (`body must contain only status and text`) — dieselbe Form wie bei `release`: was ein Request
  nicht nennen kann, kann er nicht erschleichen. Worker, Empfänger und Provenienz (`taskId`,
  `originId`, `programId`) stempelt der Server aus dem Slot.
- **`status` ist genau einer von vier** (`FLEET_REPORT_STATUSES` in `src/protocol.ts`, dieselbe
  Liste, aus der die Fußzeile ihren Text interpoliert):
  `complete` (die Scheibe ist fertig UND verifiziert) · `needs-main` (fertig, soweit möglich, eine
  Entscheidung steht aus) · `failed` (es hat nicht funktioniert, und die Lane sagt es) ·
  `handoff` (der Staffelstab: der Kontext läuft voll, die Lane übergibt an eine frische Session auf
  DEMSELBEN Worktree — fertig / offen / nächster Schritt / offene Zahlen, danach
  `POST /api/self/succeed`, siehe §succeed).
  Alles andere ist 400 mit der erlaubten Liste im Fehlertext.
- **`handoff` ist kein Urteil über die Arbeit**, sondern das Übergabedokument. Es bewegt wie jeder
  Report keine Zeile, braucht keinen `HANDOFF.md`-Commit (das ist die Datei des Haupt-Checkouts,
  nicht die einer Lane) und liegt genau dort, wo das Ergebnis derselben Lane ohnehin landet: in der
  Program-Inbox. Die MAIN sieht also eine Lane mit einem Nachfolge-Eintrag, kein neues Land.
  Eine task- und programlose Lane ohne Empfänger-Evidenz filet nur `handoff` in die
  Owner-Operations-Inbox und kann danach auf demselben Worktree `POST /api/self/succeed` nutzen.
- **`text` ist PROSA für einen menschlichen Leser**, nicht-leer und ≤ `MAX_FLEET_REPORT_TEXT`
  (4000 Zeichen). Es gibt bewusst keinen JSON-Ergebniskörper: der Empfänger ist eine Session, die
  liest, kein Reducer.
- **Ein Report bewegt NIE `Task.status`.** Für eine Lane eines aktiven Programs legt er eine
  `FleetReport`-Zeile plus einen `fleet-report`-Zeiger in dessen Program-Inbox an; alle anderen
  erfolgreichen Pfade behalten den FleetEvent-Transport unten. Er landet nicht, deployt nicht und
  schließt keine Zeile. Ein Report ist eine NACHRICHT.
- **Die Antwort ist eine Quittung, kein Echo** (seit 2026-09-18, `server.ts#fleetReportReceipt`):
  `{ok, id, report, inbox?}`, wobei `report` die Zeile OHNE `text` ist — alles, was der Server
  abgeleitet hat (`receiver`, `basis`, `provenance`, `outsideSurface`, `eventId`), bleibt drin, der
  Text, den die Lane gerade selbst geschrieben hat, nicht. Die Antwort wächst also nicht mehr mit
  der Textlänge (gemessen in b1563efb: 606 Aufrufe / 381 461 B, 73 % der Echo-Klasse). Die volle
  Zeile liest `GET /api/self/fleet-report`. Dasselbe gilt für `POST /api/self/attention` und die
  Owner-Antwort `POST /api/attention/:id/answer`: `{ok, existing, id, request}` mit `request` ohne
  den gestellten `text` (`server.ts#attentionReceipt`).
- **`outsideSurface` misst, es urteilt nicht** (`server.ts#laneOutsideSurface`). Beim Filen liest
  der Server `git diff --name-only <base>...HEAD` der Lane und zieht
  `card.surface.files ∪ card.surface.creates` der Zeile ab: die committeten Pfade außerhalb der
  Schreibfläche, sortiert. `[]` heißt gemessen und nichts draußen; `null` heißt NICHT gemessen
  (keine Zeile, keine `surfaceValid`-Karte, keine Basis, git scheiterte). Die Merge-Base mit dem
  Integrationszweig statt `worktree.baseSha`, weil ein Self-Rebase sonst main's Zwischendateien der
  Lane zuschriebe. Kein Gate: der Report wird in jedem Fall angelegt, die Zeile bewegt sich nicht.
  Die Land-Note trägt das Feld nicht — sie hat keine Diff-Liste, an die es sich hängen ließe.

**Program zuerst.** Trägt die Lane die ID eines aktiven Programs, wird der Report an DAS PROGRAM
adressiert: `basis:"program"`, `receiver:null`, `eventId:null`, genau ein ungelesener
`fleet-report`-Eintrag in `Program.inbox`. Das gilt bei lebender wie staler MAIN-Bindung; es wird
kein FleetEvent gemintet und kein Occupant-Zustellbudget gelesen. Die jeweils durch
`boundProgramForMain` gebundene MAIN liest die Zeile, also auch eine Nachfolgerin mit anderem
Tripel. Bei lebender MAIN ersetzt der schnelle Inbox-Hinweis mit der Eintrags-id die unmittelbare
Benachrichtigung des entschärften Lane-Watches; der Report bleibt allein ein Inbox-Zeiger und
erzeugt kein FleetEvent. `clarificationReceiverFor` bleibt für Fragen unverändert, weil eine
Frage einen lebenden Antwortenden braucht.

Ist das genannte Program `complete`, geht der Report einer noch laufenden Lane direkt in die
Owner-Operations-Inbox: `basis` = `owner-inbox`, `receiver` = `null`; `provenance.programId` bleibt die
ursprüngliche Program-ID. Das gilt auch bei einem noch armierten Lane-Watch der früheren MAIN.
Eine Program-lose Lane nutzt weiterhin Watch-Evidenz beziehungsweise den Owner-Inbox-Rückfall.
Dort bleiben die Ablehnungen exakt wie sie waren:

- `lane-watch evidence names multiple receiver occupants` — zwei verschiedene Watch-Occupants sind
  kein Empfänger, sondern ein Münzwurf. Bleibt wortgleich (`e2e/pins.ts`, B2).
- `only legacy lane-watch evidence exists without slotOpenedAt` · `no exact clarification receiver
  evidence` — unverändert **als Sätze**; die zweite ist für den Report seit B4 kein Endpunkt mehr,
  siehe unten.

`"program-main"` und `"program-main+lane-watch"` bleiben für persistierte Report-Zeilen lesbar,
werden für neue Reports aber nicht mehr vergeben. Die Event-Payload-Union bleibt unverändert, denn
`basis:"program"` besitzt gerade kein Event.

### B4 — der Owner-Inbox-Rückfall: ein Report muss LANDEN können

**Ein Report ist ein terminaler Fakt, eine Clarification eine Frage.** Beide Türen teilten sich
`clarificationReceiverFor`, und genau daran fiel eine owner-dispatchte Task-Lane ohne
Program-Bindung und ohne exakten Lane-Watch durch: 409 `no exact clarification receiver evidence`,
von innen weder sichtbar noch reparierbar, obwohl ihr eigener Gründungsbrief den Report VERLANGT.
Zweimal live belegt (Slot 7 / Probe-Task `3e744cb3`, Slot 3 / Task `2b2e380f`). Der damalige
Workaround war schlimmer als das Loch: ein `{kind:"lane"}`-Watch, nur armed um Empfänger-Evidenz zu
FABRIZIEREN — `b6956c9` lehnt ihn inzwischen korrekt ab.

Fehlt beides, geht der Report daher in die **bestehende Owner-Operations-Inbox (📥)**:

- **`basis: "owner-inbox"`, `receiver: null`.** Der Owner ist ein PRINZIPAL, kein Occupant. Es
  wird kein `slot/openedAt/sessionId` erfunden — die drei Felder sind auf der `FleetReport`-Zeile
  wie auf dem `FleetEvent` gemeinsam `null` (halb-null ist malformed, nicht „Transportwahl").
  **DREI Felder tragen denselben Fakt „an wen wurde das gefilet", und jedes ist im Reverse-State
  einzeln an den Empfänger gebunden** — `delivery` (wie die Zeile reist), `payload.basis` (was
  Board liest) und `FleetReport.basis` (die Zeile selbst). Ein
  ungebundenes davon scheitert nicht laut: es hydriert und LÜGT dann die Sicht an, die es liest.
  Dazu die vierte Klausel: der Owner-Prinzipal existiert nur für `kind` = `fleet-report` — ein
  Null-Tripel auf einer Watch-Completion nennt niemanden, wäre nie zustellbar und würde trotzdem
  einen Platz an der Inbox-Decke besetzen.
- **`status: "inbox"`, `delivery: "inbox"`.** `inbox` ist kein pending-Zustand, und FACT 2 wählt
  ausschließlich `pending` — der Zeile kann strukturell kein `sendText`, kein History-Append und
  kein Prompt-Journal-Eintrag zustoßen. Kein Guard, ein Zustandsautomat.
- **Eine Lane, die WIEDER filet, schließt ihre älteren offenen Zeilen selbst**
  (`server.ts#closeSupersededReports`, gemessen 2026-09-22: 27 Owner-Inbox-Reports EINER Lane, 26
  davon durch spätere Runden derselben Lane überholt und von Hand akzeptiert). Eine neue Filung
  schließt alle älteren UNENTSCHIEDENEN Reports derselben Branch mit `basis:"owner-inbox"` sowie
  Program-Reports mit `status:"handoff"` als
  UEBERHOLT: `decision.disposition:"accepted"`, `by:{rule:"superseded"}`, `supersededBy` = die Id
  des neuen Reports, Grund mit Verweis — der neueste bleibt offen, und der AKTE ist die Filung
  selbst, kein Urteil über den Inhalt. Der Dritte-Principal-Regel `accepted-by-land` zur Seite
  gestellt: eine RULE entscheidet, nie der Owner, nie eine Session. Der Program-handoff ist ein
  Übergabedokument ohne Arbeitsbehauptung; spätere Filung derselben Branch ersetzt es. Program-
  Zeilen mit `needs-main`, `complete` oder `failed` bleiben unbeurteilt bei ihrer MAIN, ebenso
  gebundene Zeilen bei ihrem Empfänger. Der Join ist die BRANCH, nicht die Belegung — die gemessenen
  Runden waren Nachfolgerinnen und Respawnes, Slot-Nummern recyceln, die Branch benennt die
  Arbeit. Das Urteil wird NICHT zur Lane getragen: die Lane, die den Nachfolger filte, hat die
  Zeile selbst überholt und ist der eine Prinzipal, den niemand mehr sagen muss.
- **Gebundene Pane-Zeilen können genau eine benannte Recovery tragen.** Wenn der erste
  `fleet-report`-Transport auf `send-uncertain` endet UND die Composer-Rollback-Messung
  `rollback=cleared` beweist, dass Fleets eigener Payload wieder aus der exakt gebundenen Empfänger-
  Pane entfernt wurde, bleibt dieselbe `FleetReport`-Zeile und dieselbe `FleetEvent.id` offen und
  `recovery.state:"retryable"` nennt Grund, nächste Aktion und Effekt. Nur dieser Schnitt darf erneut
  zustellen, und nur an denselben Empfänger-Occupant (`slot` + `openedAt` + `sessionId`) nach einer
  frischen Gate-Prüfung. Ein toter, ersetzter oder recycelter Empfänger wird `receiver-gone` mit
  `recovery.state:"terminal"`; der numerische Nachfolger bekommt nichts. Recovery acked nicht,
  akzeptiert den Report semantisch nicht, startet kein Self-Land und landet nichts. Bleibt der zweite
  Send unmessbar ohne `rollback=cleared`, bleibt die Zeile `send-uncertain` mit
  `recovery.state:"blocked"` statt generisch weitergesendet zu werden.
- **Und der Retry ist gedeckelt.** `FLEET_REPORT_RECOVERY_MAX_ATTEMPTS` (Default 5, ganze Zahl ≥ 1;
  0, negativ oder nicht-numerisch fällt auf den Default) zählt die `attempts` der Zeile, den ersten
  Transport-Paste eingeschlossen. Erreicht ein `rollback=cleared`-Fehlschlag den Deckel, wird
  dieselbe Zeile `recovery.state:"blocked"` — `reason` nennt Versuch und Deckel, `nextAction` ist
  „manual receiver acknowledgement if the pane text was read, or MAIN/owner intervention" — und sie
  wird NIE wieder gepastet; `status` bleibt `send-uncertain`, also schließt sie weiterhin nur der
  bestehende Self-ACK. Eine Zeile, die den Deckel schon trägt (Restore, älterer Server), wird VOR dem
  nächsten Paste geblockt. Gemessen an FleetEvent `8ca8c38e7af3433051ac78e5` (Report
  `ad4b19f375d44e075ee3f5cf`, Empfänger Slot 7): 1549 Versuche in ~28 h, weil nichts zählte.
- **Fleets eigener Paste ist keine Empfänger-Aktivität.** Ein Event-Transport-Send (Paste, Enter,
  Acceptance-Lesung, Rollback) läuft unter demselben `quietUntil`-Fenster wie der Resize-Repaint:
  die Bytes, die die Pane dabei malt, stempeln `lastOutput` nicht. Vorher hielt jeder
  Recovery-Paste den `receiverIdleSec`-Gate ALLER anderen pending Events desselben Empfängers zu
  (dieselbe Messung: lane-ready `a6462f2b` und merge-terminal `6b03f283` blieben bei attempts 0).
  Beide Fakten stehen in `e2e/watch.ts` §Q6 auf dem Live-Transport; der Deckel-Default und der
  Zustandsname sind in `e2e/pins.ts` gegen diese Datei gepinnt.
- **Sie überlebt ihren Worker.** `markFleetEventReceiverGone` filtert auf `receiverSlot === slotId`;
  `null` trifft das nie. Kill oder Recycle der Lane, die den Report gefilet hat, lässt die Zeile
  unberührt — terminal wird sie nur durch `POST /api/events/:id/ack` des Owners. Ein
  Self-Ack bleibt 409 (`inbox event — acknowledgement belongs to the owner`), und diese Prüfung
  steht jetzt VOR dem Occupant-Vergleich: eine Owner-Zeile hat keinen Occupant, und
  `belongs to another slot` wäre der falsche Grund.

**Was der Rückfall NICHT weitet** — jede Grenze ist ein eigener Check in `e2e/watch.ts` §B4:

| Fall | Verhalten | Warum |
|---|---|---|
| Lane MIT `programId` | unverändert 409 | ihr Ergebnis gehört der MAIN, die sie geschickt hat; ein geschlossener Rückweg dort ist ein Program-Fakt (`programReturnPath`), kein Grund, den Koordinator zu umgehen |
| zwei widersprüchliche Watch-Occupants | unverändert 409 | ABWESENDE und MEHRDEUTIGE Evidenz sind Gegenteile |
| nur Legacy-Watch ohne `slotOpenedAt` | unverändert 409 | dito |
| Lane ohne `taskId` und ohne Program | `complete`, `needs-main`, `failed` unverändert 409; `handoff` darf bei fehlender Empfänger-Evidenz in die Owner-Inbox | die Übergabe beschreibt offene Arbeit für dieselbe Branch, kein terminales Ergebnis |
| `POST /api/self/clarifications` | unverändert 409 | **eine Inbox kann nicht antworten.** Ein dorthin geleiteter Worker würde ewig warten statt ein sichtbares 409 zu bekommen |

**Die Inbox-Schuld ist hart gedeckelt.** `FLEET_EVENT_MAX_OPEN_OWNER_INBOX = 25` nicht-terminale
Owner-Zeilen; die 26. wird laut abgelehnt (409 `owner operations inbox has no FleetEvent delivery
budget`). Eigener Deckel statt der Fünf pro Slot, weil der Owner EIN Leser für die ganze Flotte ist:
fünf offene Zeilen wären von fünf Lanes einer Stunde verbraucht, und die sechste Lane stünde wieder
ohne Rückweg da. Retention: `FLEET_EVENT_KEEP_TERMINAL_OWNER_INBOX = 25` acked Zeilen —
`pruneFleetEvents(null)` ist derselbe Mechanismus mit dem Owner als Schlüssel.

Im Board erscheint die Zeile in `📥` in der eigenen Sektion „Worker reports no session can judge":
der Poll trägt dafür nur die Zahl `reportsAwaitingOwner`, die Zeilen samt vollständigem Report-TEXT
lädt das Panel aus `GET /api/fleet-report` — für diese eine Art IST der Text die Zustellung, und er
reitet darum NICHT auf dem 2-s-Poll (`src/opsevents.ts#opsPollVisible` schneidet Inbox-Reports aus
`events`; die volle Spur mit Payload: `GET /api/events`). Bei
Pane-Transport ohne Session-Ack zeigt die Operations-Fläche zusätzlich `recovery.state`,
`nextAction`, `reason` und `effect`, wenn der Server eine Recovery-Entscheidung gemessen hat.

**Weitere Ablehnungen:** MAIN und `⚙ steward` sind 409 (`not a worker lane — MAIN and the steward
cannot file a fleet report`) — es berichtet, wer ARBEITET. Hat der Empfänger kein
Zustellbudget mehr (offene Events + armed Watches ≥ `FLEET_EVENT_MAX_OPEN_PER_SLOT`, heute 5), ist
es 409 `fleet-report receiver has no FleetEvent delivery budget`. Der Program-Pfad kennt diese
Ablehnung nicht: Program-Inbox-Einträge zählen nicht gegen das FleetEvent-Budget.

### Das Zustellbudget ist sichtbar, bevor du dagegen läufst (V1b)

Diese Ablehnung war bis 2026-08-25 von außen unsichtbar: sie stand nur im 409 der Lane, die sie
bekam — fünfmal an einem Tag live belegt. Dieselbe Summe, die die drei Türen ausgeben
(`slotDeliveryBudget` in `server.ts`: offene, nicht-terminale FleetEvents + armed Watches gegen
`FLEET_EVENT_MAX_OPEN_PER_SLOT`), projiziert jetzt EIN gemeinsamer reiner Helfer
(`programReturnPath`) auf die vorhandene Sicht — **`GET /api/programs` (Owner)**, je Program als zwei additive Felder:

- `deliveryBudget` — `{state:"known", deliveryDebts, armedReservations, cap, free}` oder
  `{state:"unknown", reason}`. **`free === 0` ist exakt die Ablehnungsbedingung** der drei Türen,
  nicht eine Näherung daran.
- `deliveryBudgetNote` — EIN Satz, vom Server berechnet. Bei `free === 0` nennt er
  den Slot, die Zerlegung (`N open events + M armed watches`) und die Ablehnung, die als nächstes
  kommt.

**Zuordnung nur über die eindeutige LIVE `slot+openedAt`-Bindung.** Kein `main`, eine Bindung ohne
lebenden Occupant, oder zwei Programme, die dieselbe Occupation nennen ⇒ `state:"unknown"` **mit
Grund und ohne Zahl** — nie `0`. „Es gibt keinen Empfänger" und „der Empfänger hat keinen Platz
mehr" sind entgegengesetzte Fakten, und eine 0 läse sich als das zweite.

**Es ist eine reine PROJEKTION:** nichts wird acked, kein Watch entwaffnet, kein Cap oder Retry
bewegt, nichts persistiert — pro Request neu gerechnet wie `occupancy`, weil sich das Budget
zwischen zwei Reads ändert. Beweise: `e2e/watch.ts` (die 4-Watches-plus-1-Debt-Gegenprobe gegen die
echte Ablehnung, plus der zurückgegebene Platz) und `e2e/programs.ts` (Zuordnungsregeln und die
Byte-Gleichheit beider Sichten).

**`GET /api/self/fleet-report`** liefert die Zeilen, in denen der Aufrufer Worker oder
Occupant-Empfänger ist, plus alle `basis:"program"`-Zeilen des Programs, dessen aktuelle MAIN der
Aufrufer laut `boundProgramForMain` ist. `?open=1` filtert auf unbeurteilte Zeilen. **Retention: `FLEET_REPORT_KEEP = 20`** terminale Zeilen,
älteste zuerst verworfen. Bei `basis:"program"` heißt terminal: `decision` ist vorhanden; eine
unbeurteilte Program-Zeile altert nie allein aus der offenen Schuld. Sonst heißt terminal wie zuvor:
das zugehörige Event steht auf
`acknowledged` oder `receiver-gone` — **oder es existiert nicht mehr** (`pruneFleetReports`
behandelt ein fehlendes Event als terminal, sonst hielte eine Zeile ohne Event die Liste ewig).
Eine Zeile mit noch offenem Event wird nie gepruned. Ein Report ist also kein Archiv — was bleiben soll, gehört in den
Commit.

### Annahme — `POST /api/self/fleet-report/:id/accept`, `POST /api/self/fleet-report/:id/reject`

Die gebundene Program-MAIN kann gelandete, unbeurteilte `needs-main`- und `complete`-Zeilen
beendeter Lanes in einem Aufruf beurteilen: `POST /api/self/fleet-report/batch` mit
`{"decisions":[{"id":"<report-id>","disposition":"accepted","reason":"ERFUELLT: ja — …"}]}`.
Jeder Eintrag durchläuft die bestehende MAIN-Urteilstür und erhält ein normales Occupant-Urteil
mit Ledger und Zustellung. Vor dem ersten Urteil prüft die Sammel-Tür alle IDs, Program-Bindungen,
Status, Lane-Enden, Land-Nachweise und Gründe; 1 bis 100 unterschiedliche IDs sind zulässig.
Sie verleiht der Orchestratorin oder einer Lane kein Urteilsrecht.

**Der ACK ist ein Transport-Empfang, keine Beurteilung.** `POST /api/self/events/:id/ack` sagt
per Vertrag „ich habe Bytes bekommen" — bis zu diesem Schnitt persistierte nichts, ob die
empfangende MAIN den Diff gelesen und die Arbeit ANGENOMMEN oder ABGELEHNT hat. Eine Nachfolge-MAIN,
die ein Program aus `GET /api/self/program-execution` rekonstruiert, konnte einen angenommenen
Report nicht von einem ungelesenen unterscheiden.

```
curl -s -X POST http://<fleet-host>:<port>/api/self/fleet-report/<report-id>/accept \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"reason":"Diff gelesen, Verify zitiert, Scheibe uebernommen"}'
```

- **Der Fakt sitzt auf der REPORT-Zeile, nicht auf dem FleetEvent.** Das Event ist Transport und
  wird auf seiner EIGENEN Uhr gepruned (`pruneFleetEvents`, je Empfänger); der Report ist das
  BEURTEILTE Objekt mit eigener Retention. Ein Urteil auf dem Event verschwände, während die Zeile,
  die es beurteilt, noch da ist — und es überlüde ein Wort (`acknowledged`) mit zwei Bedeutungen.
- **`decision` ist EIN Objekt oder es ist nicht da**: `{disposition, at, by:{slot,openedAt,sessionId}|"owner"|{rule:"accepted-by-land"|"landed"|"superseded"},
  reason, fulfilled, mainAfter?}` — `mainAfter` steht auf `accepted-by-land` und `landed` (Abschnitt „Regelentscheide" unten). `disposition` ist genau einer von zwei (`FLEET_REPORT_DISPOSITIONS` in `server/types.ts`):
  `accepted` · `rejected`. Fehlt der Schlüssel oder ist er `null`, ist die Zeile UNBEURTEILT — eine
  vor dieser Tür persistierte Zeile bleibt beobachtbar unbeurteilt und wird nie zu einem Urteil
  repariert, das niemand gefällt hat. `reason` ist optionale Prosa ≤ 500 Zeichen oder `null`.
  `by: "owner"` ist die Owner-Tür unten — dieselbe Prinzipal-Asymmetrie wie
  `AttentionRequest.answer.by`, und sie ist von einem Occupant-Urteil UNTERSCHEIDBAR, weil sie ein
  Urteil von AUSSERHALB des Programs ist.
- **`fulfilled` ist das Kriteriums-Urteil NEBEN der Disposition** (`"ja"|"teilweise"|"nein"|null`,
  seit 2026-09-23, R1 der System-1.5-Auswertung). Beide Türen lesen ein FÜHRENDES
  `ERFUELLT: ja|teilweise|nein` am Anfang deiner `reason` und legen es typisiert auf die Zeile;
  `reason` bleibt dabei WÖRTLICH stehen, das Token wird nicht herausgeschnitten. Drei Eigenschaften,
  jede davon eine Entscheidung:
  - **Optional.** Eine `reason` ohne Token ist eine gültige `reason` und ergibt `fulfilled: null` —
    kein Urteil hängt davon ab, weder Annahme noch Ablehnung. Was der Schnitt kauft, ist
    Zählbarkeit: am 2026-09-22 trugen 3 von 258 Annahmegründen so ein Token von Hand, in Prosa, wo
    es niemand auswerten konnte.
  - **Verankert und GROSS geschrieben.** Das Schlüsselwort heisst `ERFUELLT:` und steht am Anfang
    der (getrimmten) `reason`. Ein deutscher Satz darf mit „Erfuellt: …" beginnen — ein liberaler
    Treffer würde diese Prosa in ein 400 verwandeln. Nur der WERT wird gross/klein-unempfindlich
    gelesen.
  - **Streng am Wert.** Steht das Schlüsselwort da, war das Wort gemeint: ein vierter Wert ist 400
    (Tabelle unten), nicht stillschweigend „kein Token".
  `disposition` und `fulfilled` sind ZWEI Fakten. Eine MAIN, die eine Scheibe annimmt, obwohl das
  Done nur zur Hälfte erfüllt ist, sagt genau das (`accepted` + `teilweise`); das eine aus dem
  anderen abzuleiten wäre der Verlust, den dieses Feld schliesst. Ein REGELURTEIL schreibt immer
  `null`: `accepted-by-land` liest einen Land und einen Post-Land-Audit, `landed` einen Land nach
  einem handoff ohne Arbeitsbehauptung, `superseded` eine spätere
  Zeile derselben Lane-Branch — keines davon ist ein Urteil über ein Kriterium. FEHLT der Schlüssel
  ganz, wurde die Zeile vor diesem Schnitt gestempelt; das wird nie zu `null` repariert. Das Feld
  steht auch auf der DECISION-Zeile in `fleet-reports.jsonl` — die Live-Liste ist ein begrenzter
  Schwanz, und die Vorwärtsmessung kommt später.
- **Bei den alten Event-Basen entscheidet die gebundene Empfänger-OCCUPATION** — `slot` + `openedAt`, und `sessionId` wird
  getragen, nie verglichen. Das ist exakt die Regel, mit der `clarificationReceiverFor` den
  Empfänger AUFLÖST („deliberately reported, never gated": ein Codex-Bind darf die Session-Id
  innerhalb EINER Occupation bewegen). Bis zum 2026-09-07 verglich diese Tür alle drei Felder und
  war damit strenger als die Auflösung: gemessen an Slot 12, dessen `Program.main` `sessionId: null`
  trug, während die lebende Pane längst eine gebunden hatte — die MAIN bekam den Report und konnte
  ihn nie beurteilen, und die Owner-Tür griff nicht, weil der Occupant LEBTE. `fleetReportFrom`
  prüft `decision.by` gegen `receiver` auf derselben Occupation: eine Zeile kann strukturell kein
  Occupant-Urteil eines Prinzipals tragen, an den sie nie gefilet wurde.
- **Bei `basis:"program"` entscheidet die aktuell gebundene MAIN des Programs.** Die Self-Tür
  liest das Program aus `provenance.programId` des Reports und fragt `boundProgramForMain`, ob es
  eines der Programs ihres Tokens ist (§Bindung); kein gespeichertes Empfänger-Tripel kann eine
  Nachfolgerin aussperren.
- **Die erste Entscheidung gewinnt.** Ein zweiter Aufruf ist 409 (`fleet report was already
  accepted|rejected`, die stehende `decision` im Body) und die Zeile bleibt unverändert — auch bei
  identischer Wiederholung. Ein Report wird EINMAL beurteilt; sonst überschriebe eine spätere
  Session das Urteil ihrer Vorgängerin.

**Die Ablehnungen, in dieser Reihenfolge:**

| Fall | Antwort |
|---|---|
| Lane als Aufrufer | 409 `a lane may not judge a fleet report — a lane files its own result, it does not accept the results its own MAIN is owed` (Route-Ebene, wie bei `release`/`attention`/`tasks`) |
| unbekannte id | 404 `unknown fleet report` |
| Owner-Inbox-Zeile (`receiver: null`) | 409 `owner-inbox report — accepting or rejecting it belongs to the owner, who has no session to bind a decision to` — **vor** dem Occupant-Vergleich, aus demselben Grund wie beim Self-ACK: eine Owner-Zeile HAT keinen Occupant, und `belongs to another session` wäre der falsche Grund |
| Program-Zeile, Aufrufer an anderes Program gebunden | 409 `fleet report belongs to another Program — only the bound MAIN of program <id> may judge it` |
| fremde oder ersetzte MAIN | 409 `fleet report belongs to another or replaced MAIN session` (dieselbe Form wie `replyClarification`) |
| Body mit anderem Schlüssel | 400 `body must contain only reason` — dieselbe Disziplin wie `body must contain only status and text` |
| `reason` kein String / > 500 | 400 mit der Grenze im Text |
| `reason` beginnt mit `ERFUELLT:` und nennt einen vierten Wert | 400 `a reason starting with "ERFUELLT:" must name one of ja, teilweise, nein — or leave the token out entirely` — und die Zeile bleibt UNBEURTEILT: ein falsch geschriebenes Token kostet den Aufrufer nicht seine eine Entscheidung |

**Wo ein Event existiert, wird der Transport mitgeschlossen, durch den SCHREIBER der ACK-Route,
nicht durch einen zweiten.** Eine Program-Zeile besitzt kein Event und schreibt nur ihr Urteil.
Ist das Event der Zeile noch nicht terminal, setzt die Entscheidung es auf `acknowledged`
(`settleFleetEventAcknowledged`, Audit-Wort `fleet_event_ack`) — eine MAIN, die geurteilt hat, hat
den Report per Konstruktion bekommen, und ein offenes Event ließe `recoverFleetReportDelivery` einen
bereits beurteilten Report erneut pasten. Ein BEREITS terminales Event bleibt exakt wie es ist
(`receiver-gone`/`subject-gone` sind Verlust-Evidenz, keine offene Schuld). `POST
/api/self/events/:id/ack` behält seine Bedeutung und jede seiner Ablehnungen unverändert.

**Was die Tür NICHT tut** — jedes davon ist ein eigener Check, keine Prosa: sie bewegt nie
`Task.status`, landet nicht, tötet oder schließt keine Lane und ändert die Retention nicht (eine
beurteilte Zeile hält `pruneFleetReports` genau wie jede andere terminale Zeile — außer solange
ihre Zustellung `pending` ist, s. u.). Kein Tick ruft sie — sie hat genau eine Aufrufstelle, und
die ist die Route.

**Die Entscheidung IST der Antwortweg eines `needs-main`-Reports.** Seit 2026-09-12 trägt
`server.ts#deliverFleetReportDecision` jedes Urteil (beide Türen und die Land-Regel) in die Pane
der Lane, die den Report gefilet hat: `[fleet] YOUR REPORT WAS ACCEPTED|REJECTED [fleet-report <id>]`
plus deine `reason` wörtlich. Wer auf einen `needs-main`-Report antwortet, schreibt die Antwort
also in `reason` (≤ 500 Zeichen) — eine zweite Nachrichtenklasse gibt es nicht, und die
Clarification-Tür bleibt für Fragen VOR dem terminalen Bericht. Das Ergebnis steht als
`decisionDelivery: {state, at, reason}` an der Report-Zeile:
Der Zustelltext nennt den Entscheider aus `decision.by` (MAIN, Owner oder Regel).
Ein abgelehntes `needs-main` ist eine Antwort auf die Frage und fordert nicht pauschal zum
Reparieren und erneuten Filen auf. Abgelehnte Urteile werden sofort zugestellt; angenommene
bleiben bündelbar, jeweils unter den bestehenden Zustell-Gates.

- `delivered` — getippt, tmux hat angenommen.
- **`pending` — die Pane der Lane war beim Urteil BESCHÄFTIGT (seit b5dc4dc2).** Nichts wurde
  getippt; die Zeile hält die offene Zustellung, `audit.jsonl` sagt
  `fleet_report_decision_undelivered … gate=busy pending`. Der Watch-Tick (`server.ts#tickWatches`,
  FACT 4) stellt sie GENAU EINMAL zu, sobald dieselbe Occupation (Slot + `openedAt`) `FLEET_REPORT_DECISION_IDLE_MS`
  (Default 3000 ms, der Wert des Merge-Idle-Guards) still ist — danach `delivered` und
  `fleet_report_decision_delivered`. Ist der Slot bis dahin leer oder recycelt, wird daraus
  `worker-gone` mit dem Grund; eine andere Occupation bekommt nie etwas. Eine offene Zustellung
  wartet auch Kill-Switch und Ruhezeiten ab (beide enden von selbst); nur eine tote Pane oder ein
  Blocking-Screen machen sie `blocked`.
- `worker-gone` — die filende Occupation ist weg (leerer oder RECYCELTER Slot, der Grund nennt
  beide `openedAt`). Eine Succession zählt dazu: die Nachfolgerin ist eine neue Occupation.
  Gemessen 2026-09-18 über 14 Tage `audit.jsonl`: alle 204 unzugestellten Urteile waren dieser Fall
  (129 recycelt, 75 leer), keines scheiterte an einem Gate (53 zugestellt).
- `blocked` — Kill-Switch, tote Pane, Blocking-Screen oder Ruhezeiten; terminal, der Grund nennt das Gate.
- `send-uncertain` — der Marker vor dem Paste, nie aufgelöst; nichts spielt ihn erneut ab.

### Die OWNER-Tür — `POST /api/fleet-report/:id/accept` · `/reject`

**Die Tür oben ist an einen Occupant gebunden, und ein Occupant kann sterben.** Gemessen am
2026-09-07 über sechs Panes: eine Program-MAIN mit einem gefileten, unbeurteilten Report war an
ihren Stuhl genagelt — ein Retire machte die Abnahme nicht schwer, sondern DAUERHAFT UNMÖGLICH,
weil `clarificationReceiverFor` den Empfänger aus dem LEBENDEN Occupant auflöst und
`decideFleetReport` gegen ihn vergleicht. Drei von sechs Sessions waren allein deshalb nicht
schließbar. Das ist der Grund, warum diese Flotte Panes ansammelte.

```
curl -s -X POST http://<fleet-host>:<port>/api/fleet-report/<report-id>/accept \
  -H "authorization: Bearer $FLEET_TOKEN" -H 'content-type: application/json' \
  -d '{"reason":"Die MAIN ist weg; Diff gelesen, Scheibe uebernommen"}'
```

- **Sie gilt NUR, wenn kein Occupant mehr lebt.** Lebt der Empfänger-Slot in der gebundenen
  Occupation, ist die Antwort 409 mit der Adresse der Tür, die OFFEN ist — die Abnahme bleibt
  fachlich bei der MAIN, und diese Tür wäre sonst ein Weg, sie zu übergehen. Die Lebendigkeit
  entscheidet EINE Funktion (`server.ts#reportReceiverLiveness`), die beide Türen lesen: eine
  zweite Kopie wäre eine zweite Antwort, die auseinanderdriftet — und die Drift wäre still in der
  schlimmsten Richtung (zwei Prinzipale dürfen, oder keiner).
- **Für eine Program-Zeile meint „lebt" die aktuelle Program-Bindung.** Solange
  `boundProgramForMain` eine lebende MAIN des Programs ergibt, bleibt das Urteil dort; bei staler
  oder fehlender Bindung öffnet die Owner-Tür wie für einen gegangenen alten Empfänger.
- **Eine Owner-Inbox-Zeile (`receiver: null`) gehört hierher**, und zwar von Geburt an: die
  Self-Tür sagt ihr wörtlich `belongs to the owner, who has no session to bind a decision to` — bis
  zu diesem Schnitt gab es diese Tür nicht, und der Satz zeigte ins Leere.
- **Das Urteil wird als OWNER-Urteil gestempelt** (`decision.by` = `owner`), nie als das der toten
  MAIN. Zusätzlich schreibt sie — anders als ihre Self-Zwillingstür — eine Trail-Zeile
  (`fleet_report_owner_decision`): das Urteil einer MAIN ist über deren eigenes
  `GET /api/self/fleet-report` und die Program-Sicht rücklesbar, ein Owner-Urteil hat keine Session,
  aus der man es lesen könnte.
- **Die erste Entscheidung gewinnt über BEIDE Türen.** Ein Report, den seine MAIN vor ihrem Ende
  beurteilt hat, ist beurteilt; der Owner liest danach das stehende Urteil (409), er überschreibt
  es nicht.
- **Sie aktuiert nichts**, in der Disziplin der Self-Tür: kein `Task.status`, kein Land, kein
  Lane-Schluss, kein Text in eine Pane. Und **kein Tick ruft sie** — ein Report, den der Owner nie
  beurteilt, bleibt sichtbar unbeurteilt, statt in ein Urteil hineinzualtern, das niemand gefällt hat.
- **Der automatische Lane-Schluss wird davon NICHT bewaffnet.** `laneAutoCloseRefusal` lehnt ein
  Owner-Urteil ausdrücklich ab (`a report of this lane was judged by the owner, not by its MAIN`):
  dieser Schluss liest ein Urteil als Beleg, dass die koordinierende MAIN die Arbeit gelesen hat und
  mit der Lane fertig ist — ein Fakt, den ein Owner-Urteil nicht trägt.

| Fall | Antwort |
|---|---|
| unbekannte id | 404 `unknown fleet report` |
| Empfänger-Occupant LEBT | 409 `fleet report receiver slot <n> is live — the verdict belongs to that MAIN through POST /api/self/fleet-report/<id>/accept\|reject` |
| bereits beurteilt | 409 `fleet report was already accepted\|rejected` (die stehende `decision` im Body) |
| Body mit anderem Schlüssel | 400 `body must contain only reason` |
| `reason` kein String / > 500 | 400 mit der Grenze im Text |
| `reason` beginnt mit `ERFUELLT:` und nennt einen vierten Wert | 400 `a reason starting with "ERFUELLT:" must name one of ja, teilweise, nein — or leave the token out entirely` — und die Zeile bleibt UNBEURTEILT: ein falsch geschriebenes Token kostet den Aufrufer nicht seine eine Entscheidung |

**ZWISCHEN DEN BEIDEN TÜREN LAG FÜR OCCUPANT-GEBUNDENE ZEILEN EIN FENSTER — gemessen am
2026-09-09 an Report `4e330915`.** Während die Vorgängerin nach `succeed` noch in der Grace lebte,
war ihre Zeile für die Nachfolgerin wegen des alten Empfänger-Tripels und für den Owner wegen des
noch lebenden Slots zugleich 409; erst der Reap öffnete die Owner-Tür. Das bleibt richtig für
`basis:"owner-inbox"` und für eine Lane ohne Program-Bindung: ihre Zeile bleibt an den
damals abgeleiteten Principal beziehungsweise Occupant gebunden. Für `basis:"program"` ist dagegen
`boundProgramForMain` der Empfänger: die neue MAIN liest und beurteilt dieselbe Program-Zeile sofort,
auch solange der Vorgänger-Slot noch lebt. **Succession verliert ihre Beurteilbarkeit nicht mehr.**

**Und die Sichtbarkeit, die die Tür allein nicht herstellt.** Ein verwaister Report war nicht nur
unbeurteilbar, er war UNSICHTBAR: sein FleetEvent geht beim Teardown auf `receiver-gone` — terminal,
und damit in KEINER der beiden Klassen, die die Operations-Inbox rendert (`opsOpen` will eine
Inbox-Zeile, `opsUnacked` eine lebende Pane-Schuld). Die Zeile lag still da, und eine Absenz las sich
exakt wie „niemand hat hingesehen". Darum:

- **`GET /api/fleet-report`** (Owner) liefert alle Report-Zeilen, wartende zuerst, jede mit einem
  pro Request ABGELEITETEN `liveness: "live" | "gone" | "owner-inbox"` aus derselben einen Funktion.
  Nie gespeichert — eine gespeicherte Kopie wäre eine Behauptung über einen Slot, der inzwischen neu
  geöffnet wurde.
- **`reportsAwaitingOwner`** reitet auf `/api/sessions` als EINE Zahl (bei 0 weggelassen, wie
  `attentionOpen`, `docs/data-saver.md`) und lässt das 📥 im Board erscheinen; die Zeilen holt das
  Panel beim Öffnen und wenn die Zahl SICH BEWEGT.
- **Eine verwaiste, unbeurteilte Program-Zeile erreicht die lebende Orchestratorin einmal als
  Hinweis.** Die Zustellung löst `{kind:"orchestrator"}` über `server.ts#deliveryRecipient` auf,
  nennt die Report-id und die bereits offene Tür. Die `send`-Audit-Zeile trägt die Report-id;
  sie verhindert eine Wiederholung beim nächsten Tick und nach einem Neustart. Ohne eindeutig
  lebende Orchestratorin bleibt die Zeile in `reportsAwaitingOwner`. Der Hinweis erteilt kein
  Urteilsrecht.
- **Die Retention hält eine wartende Zeile fest.** `pruneFleetReports` schneidet den terminalen
  Schwanz auf `FLEET_REPORT_KEEP`, und das Event einer verwaisten Zeile wurde genau in dem Moment
  terminal, in dem der Owner zuständig wurde — sie wegzupruen hätte das einzige Objekt gelöscht, auf
  das die Tür wirkt. Die Grenze ist die Tür: eine beurteilte Zeile pruned wie jede andere.

**Sichtbarkeit, zwei Sichten für zwei Leser:**

- **`GET /api/self/fleet-report`** liefert die volle Zeile inklusive `decision` — an den Worker,
  an alte Occupant-Empfänger und bei Program-Zeilen an die aktuell gebundene MAIN.
- **`GET /api/self/program-execution`** trägt den Fakt je Task-Zeile als
  `report: {id, status, disposition, decidedAt}` oder `null`. Der Join läuft über die persistierte
  `provenance` (`taskId` + `programId`), NICHT über einen Occupant — genau darum sieht ihn auch eine
  NACHFOLGE-MAIN, die später über `authority.lineage` gebunden wurde und ein anderes Tripel trägt.
  Sie ist der Leser, der `GET /api/self/fleet-report` nicht fragen kann (sie ist nicht der
  Empfänger) und sonst eine Pane lesen müsste. `disposition: null` heißt gefilet-aber-unbeurteilt;
  `report: null` heißt „keine Zeile VORHANDEN" — und weil die Retention ein begrenzter Schwanz ist,
  nennt die `unknown`-Liste genau dann eine Zeile, wenn die Decke (`FLEET_REPORT_KEEP`) erreicht ist
  und ein `null` daher auch „weggepruned" heißen kann.
- Der Fakt ist **kein Eingang des Phasen-Reducers**: `program-phase.ts` liest keine prunebare Zeile
  (sein eigener Pin sagt das), und keine Phase ändert sich durch ihn.

Die Lane-Fußzeile (`LANE_EXIT_FOOTER`) bleibt **unverändert**: sie sagt der LANE, wie sie endet —
committen, einen getypten Report filen, idle gehen. Was die MAIN danach mit dem Report tut, ist
nicht ihr Wissen und gehört nicht in ihren Brief.

### Regelentscheide — wer entscheidet was (seit 2026-09-13, keine Route)

Owner-Entscheid 2026-09-13 (er bat darum, dass entschieden wird), Spezifikation
`docs/messungen/2026-09-13-task-aggregation-a-e-fable.md` §D. Gemessen dort: 37 von 38
unentschiedenen Reports gehörten zu gelandeten Lanes, 9 von 9 Attention-Refusals waren
Succession-Artefakte, 2 von 6 unbeurteilten Rot-Audits trugen schon ein Owner-`flake` derselben
Signatur. Drei Klassen entscheidet seither eine Regel, jede mit benannter Ablehnung:

| Klasse | Entscheider | Regel |
|---|---|---|
| Program-`handoff` + Branch nach Report gelandet + Lane beendet | Regel `landed` | kein Urteil über Arbeit; Land schließt nur die Übergabezeile mit `mainAfter` |
| Report `complete` + Lane gelandet + grüner/unknown Audit | **niemand** | Land ist die Annahme; Report schließt als `accepted-by-land` mit `mainAfter` |
| Report `complete` + gelandet + rotem Audit, Urteil `flake`/`stale-test`/`unknowable` | **niemand** | jemand HAT hingesehen; die Regel liest das Urteil (seit 2026-09-15) |
| Report `complete` + gelandet + rotem Audit, danach voller GRÜNER Audit auf einem Nachfahren | **niemand** | der spätere Lauf hat diesen Baum und mehr gemessen (seit 2026-09-15) |
| Report `complete` + Lane gelandet + unbeurteiltem rotem Audit oder Urteil `real` | MAIN | die Rot-Adjudikation IST die Entscheidung |
| Report `needs-main` + gelandet | MAIN (Program) / Owner (owner-inbox) | die Frage im Report ist offen, das Land beantwortet sie nicht |
| Report auf laufender Lane (`sent`) | MAIN | wie heute |
| Attention `review-ready` | niemand | ein Land mit `mainAfter` nach `raisedAt` beantwortet sie (**nicht gebaut**) |
| Attention `blocked` (Deckel/Kappe) | MAIN/Steward | wie heute |
| Attention `decision` mit Deploy/Wire-Autorität/Regelwiderspruch | **Owner** | wie heute |
| Attention `decision` sonst (Kriterium, Folge, Landen) | MAIN | wie heute |
| Attention bei Succession des Fragestellers | niemand | **umhängen auf die Nachfolgerin statt `refused`** (§inbox oben) |
| Rot-Audit, einzige Check-Signatur in ≤ 14 d schon Owner-`flake` | niemand | Adjudikation `flake` mit `by` mit `rule` = `carried-flake` und `from:{auditAt, at}` |
| Rot-Audit, neue Signatur | MAIN (Program des Lands) / Owner | wie heute |

**`landed`** schließt nur einen unbeurteilten Program-`handoff`, nachdem seine Lane-Occupation
beendet wurde und `lane-outcomes.jsonl` für denselben Branch einen Land mit `ts ≥ reportedAt`,
`repo` und `mainAfter` enthält. Ein Audit wird dafür nicht verlangt: der `handoff` behauptet
keinen Arbeitsabschluss. Das Urteil ist `accepted`, `by:{rule:"landed"}`, `fulfilled:null` und
trägt den gelesenen `mainAfter`. Audit `fleet_report_rule_decision` und die Ledger-Zeile
`decision` belegen den Schluss. `needs-main`, `complete` und `failed` werden so nie beurteilt.

**`accepted-by-land`** (`server.ts#acceptByLandReading`, Tick `FLEET_ACCEPT_BY_LAND_MS`, Default
60 000, `0` schaltet den Timer ab; zusätzlich einmal beim Boot über den Bestand und nach jeder
geschriebenen Audit-Zeile). Schließt einen unentschiedenen Report genau dann, wenn: `status`
`complete` · seine Task-Zeile nicht `sent` · `lane-outcomes.jsonl` trägt für `worker.branch` eine
Zeile `landed` mit `ts ≥ reportedAt` (die früheste davon zählt; ein älteres Land hat die berichtete
Arbeit nicht integriert) und mit `repo` + `mainAfter` · mindestens eine Audit-Zeile deckt dieses
`mainAfter` und keine davon ist ein rot, das noch BLOCKIERT. Kein Audit ist „pending", nie grün.

**Was ein Rot kostet — und was es seit 2026-09-15 wieder öffnet.** Bis dahin schloss JEDES rote
Cover den Report für immer: jeder Land-Tip wird genau EINMAL auditiert, eine zweite Lesung dieses
Tips kam also nie. Gemessen am 2026-09-15 im Program f170dc46: 24 unentschiedene Reports, 22
gelandet, 12 allein daran offen — bei ~20 % Rot-Rate wächst die Liste mit. Zwei Fakten treffen
nach einem Rot ein, und die Regel liest jetzt beide:
· **die Adjudikation** (`server.ts#ADJUDICATION_CLEARS_RED`): `flake`, `stale-test` und
  `unknowable` sagen „jemand hat hingesehen, das ist kein Regress dieses Lands" — sie blockieren
  nicht mehr. `real` und ein UNBEURTEILTES Rot blockieren weiter; die Prinzipalie des Urteils
  (`owner`, `backfill`, Regel `carried-flake`) schränkt nichts ein.
· **ein späterer voller GRÜNER Audit auf einem Nachfahren** (`server.ts#descendantGreenAudit`):
  gleiche Repo, `proportional` NICHT gesetzt, `at` neuer als das Rot, und `mainSha` enthält den
  `mainAfter` (`git merge-base --is-ancestor`, gecacht in `server.ts#auditTipContains`; ein
  negatives Ergebnis heißt „nicht BEWIESEN enthalten" und wird genauso gecacht). Er zählt auch
  dort als Deckung, wo noch gar kein Cover existiert, und das Ergebnis trägt dann `audit: green`
  mit dem `auditAt` DIESER Zeile. Ein `real` überschreibt er nicht. Gefragt wird git nur, wo die
  Antwort etwas ändern kann (blockierendes Rot oder gar kein Cover) und höchstens
  `DESCENDANT_GREEN_PROBES` (25) Kandidaten, neueste zuerst.

Das Urteil trägt
`by:{rule:"accepted-by-land"}`, `mainAfter` und einen `reason` mit der Audit-Farbe — und, wo ein
Rot überstimmt wurde, WOMIT (das Urteil auf dem Cover oder der Nachfahren-Tip); das Event wird
wie bei den Türen quittiert, der Worker bekommt die Zustellung über denselben einen Zusteller
(`decisionDelivery`), und `audit.jsonl` bekommt je Urteil eine Zeile `fleet_report_rule_decision`
(`via=boot|tick|audit`). Ein Regelurteil öffnet den automatischen Lane-Schluss NICHT (wie ein
Owner-Urteil) und bewegt sonst nichts.

**`carried-flake`** (`server.ts#carryFlakeReading`, beim Boot über den ganzen Trail und in beiden
Audit-Senken vor dem Event). Trägt ein Owner-`flake` auf ein neues Rot, wenn: das Rot genau EINE
Signatur hat (`fails` dedupliziert ein Name UND `checks.failed === fails.length`) · eine frühere rote
Zeile ≤ 14 Tage davor exakt dieselbe einzige Signatur trägt · deren NEUESTES Urteil `flake` vom
OWNER ist (ein Backfill- oder Regelurteil ist nie Quelle, das Fenster kann sich nicht selbst
verlängern). Zwei Signaturen, keine benannten Fails, zu alte oder umbeurteilte Quelle ⇒ keine Regel.
Das Rot bleibt rot; das Board zeigt „rule carried-flake carried".

### Der automatische Lane-Schluss — `FLEET_LANE_AUTOCLOSE` (keine Route)

**Das ist kein Self-Endpoint, sondern der einzige Verbraucher des Urteils oben — und er steht hier,
weil eine Lane, die sich unbeobachtet schließt, genau die Art Verhalten ist, die verrottet, wenn nur
der Code sie kennt.** Eine Worker-Lane, die FERTIG ist, sauber, NICHTS vor main hat und keinen
landbaren Kandidaten produziert hat, bleibt sonst für immer offen: sie hält einen Dispatcher-Platz,
liest sich für jede Projektion als gesundes RUNNING, und beendet wird sie vom Owner per Hand.

**Der Schalter ist ein Deployment-Entscheid, kein Laufzeit-Zustand.** Er hat die Form von
`FLEET_CLEAN_REVIEW`: erkannt sind `1`/`true`/`on`/`yes` und `0`/`off`/`false`/`no`, jede andere
Schreibweise ist AUS **und sagt es beim Boot laut** (eine stille Vertipper-Deaktivierung hat genau
diesen Nachbarflag am 2026-07-28 ein rotes Land-Gate gekostet). **Abwesenheit heißt NICHTS TUN:**
ohne den Flag wird gar kein Timer registriert — der Tick kann sich nicht selbst schärfen.

**Geschlossen wird eine Lane NUR, wenn JEDER dieser Fakten am Live-Zustand gelesen wurde. Fehlt oder
ist einer unmessbar, bleibt die Lane offen** (`server.ts#laneAutoCloseRefusal`, jede Ablehnung trägt
ihren eigenen Satz):

| Fakt | Quelle | Warum er zählt |
| --- | --- | --- |
| `autosOn` | Owner-Master-Stop | ein irreversibler Akt läuft nie an der Pause vorbei |
| Lane, kein `⚙ steward`, kein Teardown/Restart in Flug | Slot | eine stehende Rolle ist keine verbrauchte Lane |
| kein Merge-/Commit-/Review-Job | die vier Inflight-Maps | frischer als der ~10-s-`gitOp`-Cache |
| **kein Merge-Verdikt auf Akte** | `mergeLast` | ein Kandidat, auf den jemand schauen muss — auch bei `ahead 0` |
| **nicht `awaiting:"owner"`** | Slot | benannt vor `spent-looking`, das denselben Fall über `awaiting:null` ablehnt |
| `spent-looking` | `lane-signals.ts#laneSpentLooking` | `stalled` + sauberer Baum: alive · beobachtet · idle · kein Git-Op · kein blockierender Merge · `awaiting:null` · `ahead===0` · `dirty===0` |
| `taskId` + `programId`, Program `active` | Slot + `programs` | geschlossen wird Arbeit, die eine Program-MAIN beurteilt hat |
| **kein unbestätigtes Kriterium** (`criterion.confirmedAt === null`) | Task-Zeile per `taskId` | eine Clarify-Lane wartet auf den Owner auch nach gelöschtem `awaiting`; ein MAIN-Urteil über ihren Report ist keine Bestätigung — sonst startet `card-valid` die Zeile neu und jede frische Session schlägt ein neues Kriterium vor (Task `b28b9d89`, 2026-09-15) |
| **JEDER eigene Report beurteilt** | `fleetReports` (Worker-Tripel) | „unbeurteilt" heißt jede Zeile, nicht nur die neueste |
| `decision.by` hielt bei `decision.at` Autorität | `Program.lineage` bei Program-Zeilen, sonst `receiver` | Succession ändert die heutige Bindung, nicht die persistierte Autoritätsgeschichte |
| `disposition === "killed-empty"` | `buildLaneOutcome` | frischer `rev-list --count`, nicht der Cache |

**Beide Verdikte schließen.** Die Tür heißt „beurteilt", nicht „angenommen": ein `rejected` Report
ist eine gelesene Antwort und beendet die Lane genauso wie ein `accepted`. Was NICHT schließt, ist
eine Zeile ohne Urteil. Eine `owner-inbox`-Zeile trägt kein MAIN-Urteil; eine Program-Zeile schließt
nur, wenn `Program.lineage` den urteilenden Occupant zur Urteilszeit als Autorität belegt.

**Die letzte Linie ist eine ZUSICHERUNG, keine Formalität.** `ahead` im Prädikat ist der ~10-s-Cache
von `tickGit`; `buildLaneOutcome` zählt die Commits frisch. Eine Lane, die in diesem Fenster
committet hat, kommt als `killed-dirty` an — und **eine Lane mit Commits wird NIE automatisch
geschlossen, in keinem Zustand**. Es wird dann auch keine Zeile geschrieben.

**Die Spur ist dieselbe, die ein Hand-Schluss schreibt**, plus ein Feld: die Lane-Outcome-Zeile trägt
`disposition: "killed-empty"` und zusätzlich
`autoClose: {reportId, disposition, decidedAt, decidedBySlot}`. Damit ist der Schluss **ohne Pane**
rekonstruierbar — die Zeile NENNT den Report, dessen Urteil ihn autorisiert hat. Absicht und Grenze
dieses Feldes: das Vokabular `SlotEnding` liegt in `slotstats.ts`, deshalb zählt die Endungs-Statistik
einen automatischen Schluss unter demselben `owner` wie einen Knopfdruck; wer die beiden trennen
will, joint das Outcome-Ledger, nie eine Pane.

**Der Baum geht MIT der Lane, nicht in den Waisen-Stapel** (seit 2026-09-20, SAMMELZEILE A: je
früherem Schluss blieb ein Worktree ohne Slot auf Platte — ~20 Stück am 2026-09-20). Nach der Zeile,
vor dem Teardown, entfernt der Tick den Worktree durch **dieselbe Tür wie ein Land**
(`server.ts#removeWorktreeSafe`): eine saubere, verifizierbare Lane verliert ihren Baum, eine
VERWEIGERUNG (unsauberer, unverifizierbarer Baum) wird gehorcht, nie erzwungen — der Slot schließt
trotzdem, und das Log nennt den Baum, der blieb. `killed-empty` heißt: in diesem Baum war nichts zu
verlieren; genau diese Sicherheit ist es, die die Entfernung vor dem Teardown trägt.

**Und WARUM eine Lane noch steht, steht seit 2026-09-17 auf `GET /api/sessions`.** Jede Ablehnung
oben trägt ihren eigenen Satz — der Tick hat ihn bis dahin berechnet und an seinen beiden
`continue` fallen lassen, der Aktuator lehnte also STUMM ab. Zwei Felder, EINE Ableitung
(`server.ts#laneAutoCloseView`, dieselbe Funktion, auf die der Tick entscheidet — nie eine zweite
Kopie, aus demselben Grund, aus dem `stalled` eine ist):

| Feld | Ort | Bedeutung |
| --- | --- | --- |
| `laneAutoclose` | einmal pro Antwort, neben `lands` | ob der Schalter auf DIESER Fleet scharf ist |
| `autoCloseRefusal` | je LANE-Zeile, nur wenn scharf | der Satz, auf den der nächste Tick entscheidet; `null` = nichts lehnt ab, der nächste Tick schließt sie |

`removeWorktreeSafe` löscht beim erfolgreichen Teardown den Branch nur, wenn `git rev-list
<Fork-SHA>..<Branch>` null Commits ergibt. Fehlt der gespeicherte Fork-Punkt, bleibt der Branch.
Ein gelandeter Branch mit eigener Arbeit bleibt erhalten. Der Dispatch-Tail zählt
jeden gleichen Ablehnungsgrund pro Task-Zeile; beim
dritten gleichen Versuch setzt er sie auf `pending` und schreibt den Grund in die Note.

Auf einer Nicht-Lane fehlt der Schlüssel ganz (die Antwort der Liste wäre „not a fleet-created
worktree lane" — Rauschen auf 13 von 16 Zeilen); auf einer unscharfen Fleet fehlt er auch, weil
`laneAutoclose` diesen Fall EINMAL beantwortet statt 16×.

**Der eine Zustand, der keine Klausel hat, ist die Obergrenze selbst.** `autoCloseTried` ist ein
Deckel und keine Erlaubnis, liegt darum außerhalb der Ablehnungsliste — und heißt hier
`"this occupant's one auto-close attempt is spent"`. Erreichbar ist er in genau EINER Form: ein
geworfener Teardown hat die Lane stehen lassen. Diese Lane wird nie wieder versucht, und das ist
die einzige Stelle, die es sagt. **Sichtbarmachen ist kein Schärfen** — ONE ATTEMPT PER OCCUPANT
ist unverändert, der Sensor liest nur.

Gemessene Kosten der Stille: Lane `fleet/260916113100-6888` stand am 2026-09-16 47 min
spent-looking auf einem von drei Lane-Plätzen (14:28 → Hand-Kill 15:15) und nannte keinen Grund.
Die Erklärung war **nicht** der Deckel: seine Outcome-Zeile trägt kein `autoClose`-Feld und die
`server.log` keine Zeile dazu — ohne beides kann er nicht verbraucht worden sein (er wird genau
eine Zeile vor `emitLaneOutcome` gesetzt). Übrig blieb der weggeworfene Ablehnungssatz, und die
Hälfte seiner Eingaben (`autosOn`, die vier Inflight-Maps, die Program-Zeile, das Kriterium, die
Autorität je Report) existiert nur im Prozess — von außen also strukturell unerreichbar.

**Was der Tick nie tut:** landen, `main` bewegen, eine Lane mit unbeurteiltem Report schließen, eine
fremde oder programmlose Lane schließen, einen dirty- oder `ahead>0`-Baum töten, Text in eine Pane
schreiben, oder vom Dispatch-Tick aus laufen — nichts auf dem Lane-START-Pfad beendet eine Lane. Der
Worktree bleibt liegen wie nach jedem Kill.

### Die Clone-Isolation überlebt den srv-Neustart (keine Route)

Der Lane-Ref einer Clone-Lane trägt `worktree.form:"clone"` — geschrieben nur für Clones
(`server.ts#openLaneInSlot`, `#dispatchTask`; eine Worktree-Lane trägt kein `form`, ihr Record
bleibt byte-gleich mit der Vor-Feld-Form). Die Boot-Wiederherstellung baut den Lane-Ref als
Whitelist neu und trägt `form` nach demselben Gesetz wie `letter`: **nur als geschrieben**. Nur
der erwartete Wert `"clone"` kommt zurück; jeder andere fällt für sich weg und die Lane lädt als
Worktree-Default — nie fällt die Zeile. Fehlte das Feld in der Whitelist, würde jeder srv-Neustart
die Isolation lautlos kippen: auf Platte steht weiter ein Clone, aber jeder Leser, der aus `form`
auf die Isolation schließt — der Teardown (`server.ts#removeWorktreeSafe`, gerufen aus Kill und
`landLane`, entscheidet an `form`, ob `git worktree remove` gilt oder die Verzeichnis-Entfernung
eines Clones) und der Ref-Spiegel (`server.ts#syncLaneRefs`) — liest eine Worktree-Lane, ohne Log
und ohne Fehler. Beweis: `e2e/restart.ts` — Clone- und Worktree-Richtung auf EINEM Boot; die
Mutationsprobe nimmt das Feld aus der Wiederherstellung und trifft genau diesen Check.

### Die zwei Ledger — `fleet-reports.jsonl` und `context-receipts.jsonl` (seit 2026-09-14)

Beide liegen neben `fleet.json`, sind gitignored, append-only und rotieren wie jedes
`server/persist.ts#appendEvent`-Ledger in eine `.1`-Generation. Anlass:
`docs/messungen/2026-09-14-queue-intelligenz-schichten.md` §2–3 (Reports hatten kein Ledger, 14 d:
138 geöffnet, 126 gepruned; 13 von 50 Lane-Receipts trugen `model: null`).

**`fleet-reports.jsonl`** hält jeden Report ZWEIMAL. Die Live-Liste in `fleet.json` bleibt der
begrenzte Schwanz (`server.ts#pruneFleetReports`, `FLEET_REPORT_KEEP`), unverändert. Das Ledger
behält, was der Prune löscht.

```
{"kind":"open","id","taskId","programId","slot","branch","status","basis","text","at"}
{"kind":"decision","id","disposition","by","reason","mainAfter","at"}
```

- `open` wird geschrieben, wenn `POST /api/self/fleet-report` die Zeile anlegt (Program- wie
  Occupant-/Owner-Inbox-Pfad). `text` ist ungekürzt, `at` ist `reportedAt`.
- `decision` wird an jedem Stempel geschrieben: Self-Tür, Owner-Tür und die Regeln
  `accepted-by-land`, `landed` und `superseded`. `by` ist exakt `decision.by` (Occupant-Tripel, `"owner"` oder
  `{rule}`), `mainAfter` ist nur bei der Regel gesetzt, sonst `null`. Weil die erste Entscheidung
  gewinnt, gibt es je `id` höchstens eine `decision`-Zeile.
- Eine Zeile, die vor 2026-09-14 gefilet wurde, hat keine `open`-Zeile. Fehlt eine Zeile, heißt das
  „vor dem Ledger", nicht „nie gefilet".
- Lesbar für den eigenen Task seit 2026-09-23 über `GET /api/self/memory?view=evidence`
  (§memory): aktiv, `.1` und `.archive`, seitenweise mit Coverage — der einzige Server-Leser
  dieses Ledgers.

**`context-receipts.jsonl`** (lesbar über `GET /api/context-receipts`, Owner) trägt zwei neue
Felder an allen drei Schreibern (Lane-Dispatch, zwei Program-MAIN-Gründungen):

- `model` ist **nie `null`**. Aufgelöst wird beim Schreiben (`server.ts#receiptModel`), mit
  `modelOrigin`:
  - `"spawn"`: der Slot hat das Modell selbst gepinnt;
  - `"default"`: kein Pin, und die Spawn-Zeile des Harness hat ihren eigenen Default übergeben
    (claude: `FLEET_MODEL` bzw. `FLEET_DEFAULT_MODEL`, pi-zai/pi-ox: ihr festes Modell);
  - `"ambient"`: kein Pin, und Fleet übergibt kein Modell (codex, pi, container). Dann steht dort
    `model: "ambient"`, nicht eine geliehene Id.
- `snippet: {bytes, hits, omitted}` beschreibt das Quellpaket (`context-snippets.ts#snippetReceipt`).
  `bytes` sind die UTF-8-Bytes des gelieferten Blocks, `hits` die Zahl der gezeigten Ausschnitte,
  `omitted` die im Brief genannten, aber nicht gelieferten Refs als `{ref, why}` (Prosa-Tokens
  zählen nicht). `{bytes:0, hits:0, omitted:[]}` heißt „dieser Brief trug keinen Block"; das gilt für
  jede Gründung und jede Clarify-Lane. Fehlt das Feld, ist die Zeile älter als dieser Stand.

Ein Lane-Dispatch mit gültiger `KLASSE:`-Karte ergänzt `executionClass` (`hand@1`)
und `executionRole` (`{harness, model, effort}` oder `null` für eine Klasse ohne Executor).
Das Tripel ist aus `.fleet/klassen.json` aufgelöst; ein gültiges `ROLLE:`-Tripel hat
im Receipt Vorrang. Der Spawn liest weiterhin ausschließlich die bestehende Wahl aus
`Task.spawn`. Legacy-Receipts ohne Klasse tragen keines der beiden Felder.

**Vorschau gegen Beleg im Gründungsfenster (seit 2026-10-03, Karte 91b52b3a).** Die Owner-Route
`GET /api/founding-plan` nennt je gewähltem Pack zusätzlich `anchors` und `sourceHash` — genau so,
wie das Receipt sie schreiben würde (`server.ts#declaredSourceHash` über dem gestempelten Plan) —,
die deklarierten `harnesses` und `triggers` und je Plan `plannedAt`; eine Auslassung
`harness-unsupported` nennt ihre `harnesses`. Ein privater Pack trägt dort nur `privateSourceId` und
den deklarierten Hash: sein Urteil fällt erst bei der Zustellung, die Vorschau liest die private
Wurzel nicht. Die Receipt-Zeile selbst ist unverändert. Das Fenster hält nach dem Start seine
Vorschau gegen sie (`src/protocol.ts#standSincePreview`: `same` · `changed` · `unknown` · `drift` ·
`not-delivered` · `extra`); fehlt einer Seite `head` oder `sourceHash` (Altbeleg, älterer Server),
ist der Stand `unknown`, nie `same`. „Zugestellt" heißt, der Zeiger stand im Brief — gelesen ist
unbekannt. Eine Fassung nennt das Fenster nur aus dem Suffix `-v<N>` der Paket-ID
(`src/protocol.ts#packIdFassung`, erstes echtes: `codex-native-context-v1`); kein Pack nennt ein
Modell, die Harness-Liste ist erlaubt, nicht Herkunft.

**Der aufgeloeste Plan (seit 2026-10-08, Owner-Ja F1).** Dieselbe Route liefert zusaetzlich `plan`
aus dem einen Register (`session-blocks.ts#resolveSessionPlan`): `role` (auch `nur-ordner`; `mode`
darf dann fehlen), `ort` (`worktree` · `repo` · `ordner`, sonst aus Rolle und Mode), `model`,
`effort` und `bausteine=<id>=<an|aus|ersetzt:id>,…` ergeben `planHash`, `planSatz`,
`bytesVorAuftrag` (`bytes`, die `unknown`-ids, die nicht gezaehlten Auftrag-ids) und je Baustein
`id`, `wort`, `satz`, `grenze`, `zustand`, `rollenDefault`, `harness` (gueltig mit Grund), `bytes`
(Zahl oder `unknown`) und `ersatzKandidaten`. Packs sind Zeilen `pack:<id>`, ihre Teile stehen in
`details`; `packs=` bleibt die aeltere Schreibweise derselben Schalter. Der Hash ist eine Funktion der
Entscheidung (Rolle, Ort, Commit, Tripel, Zustand je Zeile), nicht der gemessenen Bytes. `sessionAgents`
ist der Render GENAU dieses Plans. `rollen` nennt das Standard-Tripel aus
`model-register.ts#MODEL_DEFAULTS` mit Verfuegbarkeit. `start: {tuer, startbar, refusals}` ist das
Urteil der Tuer dieser Rolle ueber genau diesen Plan (`lane` fuer einen Worktree, sonst `open`;
dieselbe Funktion wie beim Start, `server.ts#planDoorVerdict`): `startbar: false` heisst, der Start
mit diesem Hash antwortet 400 mit denselben `refusals`. Ein Nur-Ordner-Plan ist an `/open` heute
nicht startbar — die Tuer liefert Spawn-Profil, Self-Credential und den portablen Vertrag immer, das
Register setzt sie fuer Nur Ordner aus.

**Der Start nimmt den Plan an (seit 2026-10-09, Karte faafc637).** `planHash` ist versiegelt: er
deckt die Entscheidung des Resolvers, den Hash des Registers (`SESSION_BLOCKS`), je gewähltem Pack
seinen `sourceHash` und die `parts=`-Wahl (`server.ts#sealedPlanHash`). Die Lane-Tueren
(`POST /api/lanes` ohne `attach`, `POST /api/slots/:id/open-worktree`) und `POST /api/slots/:id/open`
nehmen `plan: {hash, role, ort?, bausteine?, packs?, parts?}` an — dieselben Eingaben wie die
Query, `bausteine` als `"<id>=<zustand>,…"` oder `{id: zustand}`; Tripel und Ort kommen aus dem
Body wie bisher. Die Tuer plant mit derselben Antwort neu (`server.ts#foundingPlanAnswer`) und
- antwortet **409** mit `staleHash` und der vollstaendigen neuen Plan-Antwort, wenn der Hash nicht
  mehr stimmt (Register, Pack-Fassung oder HEAD bewegt) — nichts wird gestartet. Passen die Schalter
  des Aufrufers nicht mehr zum bewegten Plan (ein Pack ist weg, eine Bedingung gefallen), ist das
  dieselbe 409 mit dem Plan, wie er ohne diese Schalter steht — nie eine 400;
- antwortet **400** mit `refusals`, wenn sie den Plan nicht genau starten kann: eine angeschaltete
  Zeile, die diese Tuer nicht liefert, eine Zeile, die der Plan aus hat und die Tuer trotzdem
  liefert, oder `parts` an `/open`, das keine Session-Datei schreibt (`server.ts#planDoorVerdict`
  ueber `server.ts#planDoorRow`: `folgt` · `immer` · `nie`). Das private Regelbuch ist an jeder Tuer
  eine Claude-Zeile: eine pi- oder codex-Session laedt `CLAUDE.md` nicht;
- startet sonst genau diesen Plan. Eine Lane bekommt als `AGENTS.override.md` den Render des Plans
  am eigenen Commit (Rolle, Owner-Heft-Zeiger, Lane-Ende, Memory-Zeiger, Anker der Packs, die `an`
  sind); fuer eine Lane ausserhalb jedes Programs ist das byte-gleich die Datei der Vorschau. `/open`
  schreibt keine Datei: die Packs, die `an` sind, gehen als Gruendungs-Prompt, unter einem
  Orchestratorin-Label traegt die Karte die Anker des Plans.
Die Antwort und eine Zeile in `context-receipts.jsonl` tragen dann `plan: {hash, satz, geliefert,
ausgelassen, datei?}`: `geliefert` je Zeile `{id, weg, bytes, fassung, gemessen}` (`weg` =
`Session-Datei` · `Prompt` · `native Datei` · `plan` · `Zustellung`; `gemessen: lieferung` aus dem
gelieferten Text, `plan` aus der Messung des Plans, wo Fleet nichts schreibt; `fassung` = `sourceHash`
eines Packs, sha256 eines Fleet-Texts, sonst `unknown`), `ausgelassen` je Zeile `{id, grund}` —
`Plan: aus` mit Leitergrund oder Bedingung, oder warum diese Tuer eine `an`-Zeile nicht liefert
(eine Hand-Gruendung traegt keine Karte: `task-brief`, `source-pointers`, `lane-notes`). `datei` ist
`{pfad, bytes, sha256}` der geschriebenen Lane-Datei oder `unknown`. Unter `geliefert` steht nur, was
im gesendeten Block stand: ein Pack, dessen private Quelle bei der Zustellung fehlt, steht unter
`ausgelassen` mit `Zustellung: nicht im gesendeten Block (…)`. Jeder geplante Start hinterlaesst
genau eine Receipt-Zeile, auch wenn der Prompt nicht gesendet werden konnte oder der Orchestratorin
der Kontextplan fehlte (dann mit dem Grund unter `ausgelassen`). Ohne `plan` bleibt jede Tuer die
alte und antwortet `plan: "none"`; `packs` und `plan` zusammen sind 400. `attach` und
`bootstrap-main` lehnen einen Plan mit Grund ab (die MAIN-Tuer baut Brief, Schiene und Anker selbst).
**Der Plan über eine Neubelegung (seit 2026-10-11).** Ein mit `plan` gestarteter Slot trägt ihn als
`plan` im Slot-Record (`server/types.ts#SlotPlan`: Hash, Schalter, Tür, Ort). Eine Lane-Nachfolge und ein
Harness-Wechsel fragen `acceptFoundingPlan` mit genau diesem Plan und dem Harness/Modell/Effort der neuen
Session erneut (`server.ts#carrySlotPlan`, keine zweite Ableitung): bei exakter Antwort schreibt die neue
Session die Datei des Plans, die Receipt-Zeile ist der Plan-Block, die Antwort trägt ihn unter `plan`.
Sonst antworten Tür und Receipt-Zeile (soweit die Tür eine schreibt) `plan: "none"` mit `planGrund`
(der Grund der Tür, z. B. der verschobene Hash nach einem Harness-Wechsel) und `planHash`, und die neue
Session startet wie eine ungeplante. Eine MAIN-Nachfolge (Program- oder ungebundene Schiene) trägt einen
`/open`-Plan nie weiter — ihre Nachfolgerin gründet die Nachfolge-Schiene mit eigenem Brief und
Kontextplan — und sagt das als `plan: "none"` mit Grund. `bootstrap-main {slot}` (Attach) gründet nichts:
die MAIN behält ihre Belegung und den Plan, die Antwort nennt `plan: {hash, kept: "attach"}`. Ein Slot ohne
Plan bekommt keines dieser Felder.

**Die Anatomie eines Packs (seit 2026-10-09, Karte dd549bce).** `sources` ist der **Kern** eines
Packs — er kommt immer mit, wenn die Leiter das Pack waehlt. Daneben darf ein Pack im Manifest
`.fleet/context-packs.json` (und ein Fleet-Seed in `context-packs.ts`) tragen:
- `zusaetze`: 1..8 `{id, bedingung, sources}`; `bedingung` nennt mindestens einen der Schluessel
  `triggers` (ein Trigger der Gruendung trifft), `positions` (`lane` · `main` · `orchestratorin`),
  `harnesses`; der Zusatz ist an, wenn **jede** genannte Bedingung haelt. Eine Zusatz-Quelle ohne
  `id` heisst `<zusatz>-<n>`;
- `fassung`: `vorgeschlagen` · `gilt` · `veraltet` — getragen und quittiert; sie bewegt die Leiter
  **nicht**, das tut allein `status` (Entscheid der MAIN, 2026-10-09);
- `varianten`: je Position `{sources, useWhen?}` — ein eigener Kern (und Zweckzeile) fuer diese Position.
Ein privates Pack traegt nur `fassung`. Jede Quelle einer Anatomie wird wie eine Kern-Quelle gegen
den Baum geprueft (`context-manifest.ts#packAnatomyIssues`, ueber den geteilten Validator); jeder
Fehler macht das ganze Pack `manifest-invalid`. Der Plan loest je Position auf
(`context-plan.ts#resolvePackAnatomy`; Position: Lane-Gruendung `lane`, MAIN `main`, Orchestratorin
`orchestratorin`): die gelieferten `sources` sind Kern (oder Variante), dann die Zusaetze, die an
sind; die Auswahl traegt `anatomie: {kern, variante, zusaetze[{id, bedingung, an, verfehlt?, teile}],
fassung?}`. `GET /api/founding-plan` (Feld `anatomie` am gewaehlten Pack) und die Receipt-Zeile
(`selected[].anatomie`) tragen **dasselbe Objekt**, also byte-gleich; der versiegelte `planHash`
deckt es mit. Ein Pack ohne Anatomie hat kein `anatomie`-Feld: Plan, Receipt und Hash bleiben wie
vorher, alte Receipts lesen unveraendert. Ohne bekannte Position gilt der Standard-Kern und ein
positionsgebundener Zusatz bleibt aus.

### `tasks-archive.jsonl` — archivieren löscht nicht (seit 2026-09-15)

`server.ts#capTasks` verdrängt ab `MAX_TASKS` terminale Zeilen (`done`/`archived`) aus
`fleet.json`. Vorher gingen Text, Karte, Brief und Kommentare dabei verloren, und `unarchive` erreichte
eine archivierte Zeile nur, solange sie noch nicht verdrängt war. Das Ledger liegt neben `fleet.json`,
ist gitignored und append-only. Anders als die zwei Ledger oben läuft es **nicht** über `appendEvent`:
es rotiert nicht, weil eine überschriebene `.1`-Generation wieder ein Löschen wäre.

```
{"ts","event":"terminal"|"evicted","task":{…die volle Zeile…}}
```

- `terminal` schreibt jeder `saveState`, der eine Zeile terminal vorfindet, deren Status oder
  `disposition` das Ledger noch nicht hat (`server.ts#archiveTerminalTransitions`). Zeilen, die beim
  Boot schon terminal waren, bekommen keine nachträgliche Zeile; bei ihrer Verdrängung stehen sie ganz drin.
- `evicted` schreibt `capTasks` **vor** dem Drop und synchron. Scheitert das Schreiben, bleibt die Zeile
  in `fleet.json`, und der nächste Cap versucht es erneut. Eine live Zeile erreicht diesen Schreiber nie.
- `POST /api/tasks/:id/archive` nimmt optional `{grund, beleg}` an und legt dann
  `disposition{grund, beleg?, by:"owner", at}` an die Zeile. Ohne `grund`/`beleg` im Body entsteht keine
  `disposition`; ein nicht-string oder leerer `grund` gibt 400. Verlässt die Zeile `archived`, fällt
  `disposition` weg. Das Ledger behält sie.
- `POST /api/tasks/:id/unarchive` auf eine Id, die nicht mehr in `fleet.json` steht, stellt ihre
  **jüngste** Ledger-Zeile als `pending` wieder her (ohne Slot, ohne `disposition`, Audit
  `task_archive_restore`). Kennt das Ledger die Id nicht, bleibt es bei 404.
- `./register.sh --archived <muster>` sucht mit `grep -i` im Text der jüngsten Zeile je Id und gibt
  `id | kind | status | disposition.grund | erste 100 Zeichen` aus. `—` heißt dabei „kein Grund
  angegeben“. Fehlt die Datei, meldet das Skript UNKNOWN mit Exit 1. Das ist etwas anderes als ein leeres Archiv.

## rueckfrage — `GET /api/self/rueckfrage`, `POST /api/self/rueckfrage`

**Die bewusste Antwort auf Claude Codes Rechte-Frage einer Pane** (Owner 22.10.). Keine Zustellung tippt je in die Frage;
diese Tür tippt genau eine Taste (`freigeben` = „1“, `ablehnen` = Esc), nur solange genau der Dialog auf dem Schirm steht,
dessen `kennung` der Aufrufer aus dem GET kennt. Body: nur `slot`, `kennung`, `wahl`.

**Wer meldet, wer darf.** Steht eine Pane länger als `FLEET_WARTE_HINWEIS_SEC` (Standard 180 s) an der Frage, meldet der Server
sie einmal je Frage per Postfach (`server.ts#tickWarteHinweis`):

- ein Sitz **mit** Öffnerin (`openedBy`) meldet ihr, unter ihrer Session-Adresse, wie bisher;
- ein Sitz **ohne** Öffnerin (jeder über die Owner-Tür geöffnete) meldet seit 2026-10-30 der **Orchestratorin** seines Fleets,
  unter ihrer Rollen-Adresse (`{kind:"role", role:"orchestrator"}`). Der Owner will, dass eine Session, die im Classifier hängt oder
  eine Permission gebraucht hat, automatisch erkannt und vom Orchestrator gelöst oder an ihn weitergegeben wird. Sie löst sie über diese Tür oder gibt sie an den Owner weiter;
- ein Sitz meldet nie sich selbst als Empfänger, und es gibt keine automatische Antwort;
- lebt **keine** Orchestratorin (null oder zwei Halterinnen der Rolle), geht der Hinweis eines Sitzes ohne Öffnerin an den
  **Owner**, über den Weg, den es schon gibt: die Nachricht an die Rollen-Adresse `orchestrator` ohne Halterin eskaliert
  (`server.ts#resolveMessageAddress`, `escalatedTo: "owner"`). Sie steht in seinem Postfach (`GET /api/messages`, Board-Reiter
  Postfach) und als Zeile `message` in seinem Eingang (`receiverSlot: null`), einmal je Frage. Ist sein Eingang voll
  (`FLEET_EVENT_MAX_OPEN_OWNER_INBOX`), wartet der Hinweis auf den nächsten Takt. Die Zeile schließt der Takt selbst, sobald der
  Sitz fort ist oder seine Pane die Frage nicht mehr zeigt, damit diese Zeilen den Eingang (25, geteilt mit Berichten und
  Nachfolge-Schulden) nicht füllen; der Satz im Hinweis nennt den Grund (keine Halterin der Rolle, mehrere, oder die Orchestratorin
  selbst). Jedes Schließen steht im Audit (`warte_zeile_zu`, mit dem Grund: Sitz fort oder Frage vom Schirm). Nach einem Neustart
  des Servers beginnt jede Episode neu; eine noch stehende Frage kann darum ein zweites Mal gemeldet werden, was begrenzt und
  harmlos ist. Eine Unterdrückung über Leben hinweg gibt es bewusst nicht: die Frage ist nur „Kopf · Frage“ ohne Befehl, jede
  Bash-Frage eines Sitzes liest sich gleich, und ein alter Hinweis würde jeden späteren Hänger verschweigen;
- steht die **Orchestratorin selbst** an einer Rückfrage, geht ihr Hinweis ebenso an den Owner (sie meldet sich nicht selbst; ihr
  Eintrag im Postfach ist als von ihr gelesen gebucht, damit er nicht in ihre eigene Pane zurückkommt);
- ein Sitz, dessen Öffnerin **nicht mehr lebt**, gilt wie ein Sitz ohne Öffnerin (Orchestratorin, sonst Owner); eine lebende
  Öffnerin bleibt die alleinige Empfängerin. Eine Lane bleibt beim Lane-Hook (`harness-block`).

**Lesen und antworten dürfen** die Öffnerin des Sitzes und die Orchestratorin, diese für jeden Sitz, auch ohne Öffnerin. Jede
andere Session und der Sitz selbst bekommen 409; getippt wird dann nichts. Lebt keine Orchestratorin, bleibt die Tür für einen
Sitz ohne Öffnerin zu: der Owner antwortet in der Pane des Sitzes. Eine Lane meldet weiter über den Lane-Permission-Hook an ihre MAIN.

**agys Werkzeug-Frage** (seit 2026-11-23, Mängel 412; `server/agy-rueckfrage.ts`, gemessen an agy 1.5.15). Ein agy-Sitz, der ein
MCP-Werkzeug aufruft, steht an „Allow calling this tool?“ mit sechs Wahlen. Hinweis, Empfänger und Rechte sind dieselben wie bei
Claude; die Frage im Hinweis heißt `<server>/<tool> · Allow calling this tool?`. Was anders ist:

- **Die Argumente stehen nicht im Dialog**, nur der Werkzeugname. Das GET liest den wartenden Aufruf darum aus der letzten Zeile
  des Transkripts, das Fleet dem Sitz gebunden hat (`tickAgyBind`), und gibt ihn als `aufruf: {werkzeug, argumente}` mit. Die
  `kennung` bindet Gespräch, Schritt, Werkzeug, Argumente und Dialog: ein zweiter Aufruf desselben Werkzeugs hat eine andere.
  Ohne gebundenes Gespräch, oder wenn die letzte Zeile nicht genau ein wartender Aufruf dieses Werkzeugs ist, antwortet die Tür
  409 und tippt nichts; dann antwortet die Person in der Pane.
- **Die Tasten:** `freigeben` tippt „1“ (diesen einen Aufruf erlauben), `ablehnen` tippt „4“ (diesen Aufruf ablehnen). Eine Ziffer
  wählt in agy sofort, ohne Enter. Keine Wahl dieser Tür speichert etwas; „für dieses Gespräch“ und „in settings.json“ (Wahl 2, 3,
  5, 6) bleiben der Person.
- **Keine Zustellung tippt in den Dialog** (`AGY_HARNESS.readiness.blocks`): ohne diese Sperre tippte eine Zustellung ein Enter
  hinein, und ein Enter wählt die markierte Wahl.
- **Nur agys eigene Form zählt:** die Frage ab Spalte 0, genau die sechs Wahlen mit dem Werkzeug aus der Kopfzeile, darunter
  „↑/↓ Navigate · tab Amend“ und als letzte Zeile „esc to cancel“. Gemessen: agy rückt Modelltext ein, und unter jeder Antwort
  stehen seine Eingabezeile und Fußzeile. Eine Antwort, die den Dialog wörtlich nachschreibt, ist darum keine Frage.

**agys Befehls-Frage** (seit 2026-11-23, gemessen an agy 1.5.15). Einen Befehl, den agys eigener Bewerter nicht selbst
durchlässt (meist einer, der aus der Sandbox heraus soll), fragt agy mit „Run this command?“ und vier Wahlen. Hinweis, Empfänger,
Rechte und Tür sind dieselben; die Frage im Hinweis und auf dem Board heißt `Command · Run this command?`, ohne den Befehl, denn
der ist Modelltext. Das GET gibt den wartenden Befehl aus der letzten Transkriptzeile als `aufruf: {befehl, argumente}` mit und
bindet nur, wenn der Dialog genau diesen Befehl zeigt (bis auf agys Zeilenumbruch und Folgen von Leerraum; was läuft, ist der Aufruf aus dem Transkript, und das GET zeigt seine `CommandLine`). `freigeben` tippt „1“ (den Befehl einmal ausführen), `ablehnen` tippt „4“
(abbrechen); „für dieses Gespräch“ und „in settings.json“ (Wahl 2 und 3) bleiben der Person. Die Frage gilt, sobald agys
Fußzeile ab Spalte 0 unter der Navigation dieses Dialogs steht; weicht darüber etwas von agys gemessener Form ab (der Befehl ist
Modelltext, auch in Wahl 2 und 3), kommt der Hinweis trotzdem, und die Tür antwortet 409.

## harness-block — `POST /api/self/harness-block`

**Wer erfährt, dass eine Lane an einem Dialog hängt, den nur ein Mensch beantworten kann.**
Gemessener Anlass (2026-09-13): Lane `2d3c8f44` (Slot 5) stand im Bypass-Modus auf Claude Codes
„Dangerous rm operation on possibly-empty variable path: $SP/$v … Do you want to proceed? ❯ 1. Yes /
2. No“. Kein Fleet-Sensor sah es (`server.ts#paneReadiness` kannte Blocks nur für codex/pi; seit
2026-09-15 kennt es für claude den Trust-Dialog), und ein Server-Paste+Enter hätte die vorausgewählte
„1. Yes“ getroffen. Seit 2026-10-22 ist jede Rechte-Frage mit „1.“ und „Esc to cancel“ ein blockierender
Schirm (`server.ts#CLAUDE_PERMISSION_QUESTION`): keine automatische Eingabe tippt hinein.

**Zwei Hälften, und nur die zweite ist diese Route.** `.claude/settings.json` (getrackt) registriert
`.claude/hooks/lane-permission.ts` zweimal:

- **`PermissionRequest` → `decide`** (synchron, rein lokal, kein Netz): in einer Lane gibt der Hook
  `decision.behavior: "deny"` mit einem Grund aus, der die Anfrage WÖRTLICH zitiert und eine sichere
  Umformulierung nennt (für ein `rm` mit ungeschützter Variable `"${SP:?}/${v:?}"`). Außerhalb einer
  Lane gibt er NICHTS aus — Claude Code fragt dann genau wie ohne Hook. Exit ist immer 0: kaputtes
  Hook-JSON blockiert nie (Exit 2 wäre blockierend).
- **`PermissionRequest` und `Notification` (`permission_prompt|elicitation_dialog|agent_needs_input`)
  → `report`** (`async: true`, das Netz verzögert also nie eine Entscheidung): POST an diese Route.
  `idle_prompt` ist bewusst nicht dabei — eine idle Lane ist das normale Ende eines Zuges, und die
  done-looking-Sensoren sehen sie ohnehin.

**Gemessen mit Kontrolle** (claude 2.1.270, Scratch-tmux, `--dangerously-skip-permissions`): ohne
Hook erscheint der Dialog; mit dem Deny-Hook erscheint er nicht, das Modell bekommt den Grund als
Tool-Fehler und macht mit dem nächsten Schritt weiter, ohne dass jemand tippt; der Report-POST kommt
an. `permission_prompt` feuert auch im Bypass-Modus (6 s nach dem Dialog). **Was ein Hook NICHT
bekommt:** den Fragetext des Dialogs — die Eingabe trägt nur `tool_name` + `tool_input`. Der Grund
zitiert darum die Anfrage, nicht die Frage.

**Das Lane-Kriterium ist `FLEET_SELF_LANE='1'`,** gebacken von `server.ts#ensureSlot` aus
`s.worktree` — demselben Prädikat, auf das jede lane-only Route hier 409 antwortet (auch diese).
`FLEET_SELF_SLOT` steht seit `d02f1ec` in JEDER Pane und taugt dafür nicht. Daneben backt
`ensureSlot` `FLEET_SELF_URL` (`http://<FLEET_HOST>:<FLEET_PORT>`): die Pane hat sonst keine
Host-Quelle, und in eine getrackte Datei darf keine. Eine Pane, die vor diesem Schnitt gespawnt
wurde, trägt beides nicht — der Hook reicht dort `ask` durch, bis zum nächsten Spawn.

```
curl -s -X POST "$FLEET_SELF_URL/api/self/harness-block" \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' \
  -d '{"signal":"denied","tool":"Bash","detail":"for v in a; do rm -rf $SP/$v; done"}'
```

- **Der Body trägt genau `signal` (`denied`|`waiting`), `tool` (String oder null) und `detail`**;
  jedes weitere Feld ist 400. Slot, Branch und Empfänger kommen aus der Token-Zeile. `detail` wird
  serverseitig auf `HARNESS_BLOCK_DETAIL_MAX` (300) gekappt und jede 32+-Hex-Folge zu `…` redigiert
  — der Hook tut es auch, der Server verlässt sich nicht darauf.
- **Empfänger:** die LIVE gebundene Program-MAIN der Lane (Pane-Zustellung, `receiverIdleSec: 0`),
  sonst die Owner-Inbox. Nicht die Empfängerkette der Reports: die kann ablehnen, und eine hängende
  Lane ist genau der Fakt, der nicht mangels Watch abgelehnt werden darf. **Und stirbt die Lane,
  solange ihre Zeile noch offen im Posteingang liegt, schließt der Subject-Sweep sie selbst:**
  `subject-gone` mit dem benannten Grund „lane gone“ in der Trail-Zeile — ein Dialog, den niemand
  mehr beantworten kann, ist keine Schuld des Owners (2026-09-22: vier solcher Zeilen im gemessenen
  Stapel, alle von Hand geschlossen). Zeilen an eine lebende MAIN fasst der Sweep nie an.
- **Dedupe:** eine OFFENE `harness-block`-Zeile je (Lane-Belegung, Empfänger, `key`, `escalated`);
  `key` = sha256(signal, tool, detail), 16 Hex. Ein zweiter gleicher Aufruf erzeugt keine Zeile, er
  hebt `payload.count` der offenen. Antwort `{ok, event, deduped, count, escalated}`.
- **Eskalation ab dem 3. gleichen Aufruf** (`HARNESS_BLOCK_ESCALATE_AT`): der erste Deny ist ein
  Ausrutscher, der zweite gleiche ist der wörtliche Retry, den der Deny-Text noch zulässt, der dritte
  sagt, dass der Text nicht wirkt — eine Schleife, die einen Menschen braucht. Sie bekommt EINE
  eigene Zeile (`escalated: true`), auch solange die erste ungelesen ist. Gezählt wird im
  Serverprozess je Belegung; ein Neustart vergisst die Zählung.
- **Budget:** bei einer MAIN `server.ts#slotDeliveryBudget` (`free === 0` ⇒ 409, nichts gemintet);
  für die Owner-Inbox ein eigener Deckel `HARNESS_BLOCK_INBOX_MAX` (10 offene), damit eine
  schleifende Lane keine Reports verdrängt und umgekehrt.
- **Trail:** JEDER Aufruf schreibt genau eine `harness_block`-Zeile in `audit.jsonl` — gemintet,
  dedupliziert oder übersprungen — mit Signal, Tool, Key, Zählung und Empfänger, nie mit dem Token.
- **Ablehnungen:** 401 ohne/mit unbekanntem Token · 409 `not a lane` für eine Nicht-Lane · 400 für
  einen fremden Body · 409 ohne Zustellbudget.

**Außerhalb dieses Schnitts:** ein Push an den Owner (eigener Punkt `Decision-Push`), codex/pi
(dort bleibt der Bildschirm-Muster-Weg), merge-/review-Worker (sie laufen mit
`--setting-sources ""` und laden die Datei nicht).

## land — `POST /api/self/tasks/:id/land`

**Die eine Self-Route, die einen Integrations-Branch bewegt.** Eine gebundene Program-MAIN landet
eine done-looking Lane ihres EIGENEN Programs — ohne Owner-Token. Nicht-Lane-only (Lane 409,
`⚙ steward` 409, beides nie 401). **Ihr Body ist GESCHLOSSEN** (`server.ts#landSwitchesFrom`): leer
oder ein Objekt aus den Schaltern unten, je ein Boolean; jedes andere Feld ist 400. Program kommt aus
der Bindung, die Lane aus der Zeile, das Repo aus dem eigenen Checkout, der Kandidat aus dem HEAD der
Lane — ein Schalter sagt nur, WIE dieser Kandidat landet. Es gibt keine zweite Merge-Implementierung
— gelandet wird durch DASSELBE `mergeJob`, das die Owner-Route ruft (`e2e/pins.ts`: genau zwei
Aufrufstellen, beide Routen, kein Tick).

```
curl -X POST http://<fleet-host>:<port>/api/self/tasks/<taskId>/land \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN)
# eine Live-Bau-Lane: sie landet als EIN Commit (Default, §squash) und läuft weiter (§keep):
curl -X POST http://<fleet-host>:<port>/api/self/tasks/<taskId>/land \
  -H @<(printf x-fleet-self-token:%s $FLEET_SELF_TOKEN) -H 'content-type: application/json' -d '{"keep":true}'
```

Erfolg: `{running:true, task, laneSlot, candidate, sessionIdMatch, selfLand, squash,
watch:{kind:"merge",target:<laneSlot>}}`. **Sofort danach `POST /api/self/watch` mit genau diesem
`watch`-Objekt abonnieren** — jedes nicht-grüne Ergebnis (Konflikt, rotes Verify, unbekanntes
Verify) erreicht dich über das bestehende merge-terminal-Event. Die Route macht KEINEN Retry und
öffnet KEINE Attention: was bei einem roten Land zu tun ist, ist das Urteil der MAIN.

Kommst du zu spät zum Abo — oder landet ein anderer (Owner ⏏/⏫, Confirm) die Lane deines Tasks —,
bleibst du trotzdem nicht stehen: der terminale Land armt dir denselben Watch selbst und gibt ihn
aus (§watch, letzter Punkt). Das ersetzt das eigene Abo NICHT (es deckt nur den LAND, nicht das rote
oder aufgelöste Verdikt, bei dem nichts landet), aber ein gelandeter Task erreicht dich als Ereignis.

**Die Ablehnungsleiter, in dieser Reihenfolge, jede mit eigenem Satz** (die Sätze sind
unterscheidbar, weil sie den Aufrufer an verschiedene Stellen schicken):

1. nicht gebunden (§Bindung). Danach, noch VOR der Zeile: hat KEINE Bindung dieser Belegung die
   lebende `sessionId` aufgezeichnet, die Identitäts-Ablehnung von Sprosse 2 — so hängt sie nie davon
   ab, welche Zeile genannt wurde. Dann die Zeile (404), ihr Program unter den eigenen (409 `belongs
   to no program of this MAIN`), und Sprosse 2 noch einmal gegen GENAU dieses Program.
2. **`sessionId` muss EXAKT stimmen.** Die einzige Route, die sie GATET statt sie nur zu melden:
   `slot+openedAt` allein identifiziert die Okkupation, aber Landen ist der Akt, bei dem ein
   unbestätigter Occupant kein kleineres Problem ist. Beide Seiten `null` zählt als exakt (eine
   Fleet, deren Harness keine Session-Id pinnt, kann die Route sonst strukturell nie benutzen).

   **Und die Bindung LERNT, statt zu erstarren.** `bootstrapProgramMain` stempelt das Tripel zur
   Bind-Zeit; ein Harness, der beim Spawn keine Session-Id pinnt (codex), hat dort `sessionId:null`
   und erfährt die echte Id erst danach. Weil diese Sprosse exakt vergleicht, machte genau dieser
   Lernvorgang aus einer gültigen Bindung eine dauerhafte 409 — und `bootstrap-main` heilt es nicht,
   weil sein Live-Occupant-Guard für dieselbe laufende MAIN `existing:true` antwortet (gemessen
   2026-08-25: Programm 6fcc2971, Slot 3, zwei 409). Seit `backfillProgramMainSessionId` füllt jede
   Stelle, an der ein Slot seine Id lernt (Codex-Auto-Bind, `/codex-bind`, ein Heal, der eine
   entdeckte Id über den Respawn trägt — und der Boot, für schon festgefahrene Bindungen), das
   aufgezeichnete `null` nach. **Der Vergleich selbst ist unverändert:** eine aufgezeichnete
   NICHT-null-Id wird nie überschrieben (`divergent` bleibt `divergent`, und der Owner rebindet),
   ein abweichendes `openedAt` wird nie angefasst, und ein Programm, das nicht `active` ist, auch
   nicht. Geschlossen wird nur das Fenster zwischen Binden und Lernen.
3. Zeile unbekannt (404) · Zeile eines fremden Programs · `kind` nicht `auftrag` · Zeile schon
   `done` (`already landed`) · Zeile nicht `sent` · kein lebender Lane-Slot.
4. Lane-Repo ≠ eigener Checkout (`repoKeyOf`) — ein Land reicht nie über Repo-Grenzen. Ein nicht
   ableitbares Repo scheitert als ES SELBST, nie still als „passt".
5. **Policy vorhanden und nicht `off`** (§promotion). Der Satz NENNT den Zustand: `(absent)` und
   `(off)` sind unterscheidbar, weil „nie gesagt" und „ausdrücklich nein" verschiedene Dinge sind.
6. **Das Repo braucht einen EIGENEN `FLEET_VERIFY_CMD_REPOS`-Eintrag.** Das globale
   `FLEET_VERIFY_CMD` ist für das Fleet-Repo geschrieben und beendet sich außerhalb mit 42 ⇒
   `verify.ok:null` ⇒ unbekannt, und unbekannt ist nie grün. Eine Erlaubnis über ein Repo, das nur
   „unbekannt" antworten kann, wäre eine, die nie greift — also Ablehnung VOR dem Start.
7. Kandidat nicht lesbar ⇒ Ablehnung (ein unbekannter Kandidat wird nie gelandet).
8. **Duplikat:** trägt genau dieser Kandidat schon eine `fleet/land`-Note, ist er bereits auf dem
   Integrations-Branch ⇒ 409 `already landed`. Abwesende oder unlesbare Note blockt NIE — der
   Note-Schreiber ist best-effort, und „ich konnte nicht lesen" ist kein Beleg für ein Land.
9. **Der Progress-Guard, und er ist bewusst KEIN Zähler.** Abgelehnt wird ausschließlich der
   *buchstäblich unveränderte* Retry: das letzte Verdikt der Lane ist ein Nicht-Land-Verdikt, das an
   genau diesen Kandidaten gebunden ist — seither wurde nichts aufgezeichnet und der Baum hat sich
   nicht bewegt. 409 `no progress since the last verdict — repair or escalate`. Ein neuer Commit,
   ein reparierter Baum, irgendein neues Verdikt: durchgelassen. Grund (Owner-Policy 2026-08-23):
   Reparatur ist durch ein PROGRESS-BUDGET begrenzt, und wiederholte Nicht-Bewegung ist eine
   ESKALATIONSKLASSE — ein fester Versuchs-Deckel stoppt die reparierende MAIN und sagt nichts über
   die kreisende.
   **AUSNAHME seit 2026-09-06: ein Gate, das den Baum NIE ANGESEHEN hat, bindet den nächsten Aufruf
   nicht.** Trägt das letzte Verdikt `verify.ok:null` mit `waitedOut` (nie gestartet, die ganze
   Wartezeit am Suite-Mutex, dann gekillt) oder `timedOut` (mitten in der Arbeit gekillt), dann hat
   es über diese Bytes nichts ausgesagt — der zweite Lauf wiederholt keine Antwort, er erzeugt die
   erste. Die Ausnahme gilt nur für Verdikte OHNE ungeprüfte Konfliktlösung (die ⏸-Ablehnung von
   Sprosse 13 ist eine andere Frage und bleibt). Gemessen am Land von `c3604ce3`: `resolved,
   landed:false`, `waitedOut`, 44 von 46 Minuten Schlange — die Lane war fertig und sauber, konnte
   ihre Bytes also nicht mehr bewegen, und main-Bewegung öffnet den Guard nicht (`4761020`); der
   Kandidat war auf dieser Sprosse dauerhaft tot. **Ein SKIP (`ok:null` ohne beide Flags) ist
   ausgenommen von der Ausnahme:** er ist die eigene Entscheidung des Kommandos über genau diese
   Bytes, identische Bytes überspringen identisch — die Prämisse des Guards hält.
   **Und EINMAL je Kandidat seit 2026-09-14: ein Gate, dessen Suite-Server nie hochkam.** Meldet die
   Kette selbst `e2e-stage.sh#stage_server_start_failed` (exit 3 UND die Zeile „server did not come
   up (phase: …"), setzt `runVerify` `verify.ok:null` + `serverDown` — kein Check lief, nie grün, nie
   Auto-Land (gemessen am Hooks-Land `a60b610f`, §11.2i: 0 FAIL-Zeilen, kein server.log, und der
   Neuland-Aufruf war als no-progress verweigert). Der identische Kandidat wird genau einmal neu
   zugelassen (`server.ts#serverDownRetrySpent`, speicherresident, verbraucht erst beim Job-Start);
   ein zweites `serverDown` auf denselben Bytes bindet wieder mit `gate:"server-down"` und schickt
   zur `server.log` der aufbewahrten Instanz — ein Baum, dessen Server nicht bootet, scheitert genau
   so, jedes Mal. Exit 3 ohne Zeile oder Zeile mit exit 1 bleibt `ok:false`.
   **Die Ablehnung nennt ihren Zustand:** das Feld `gate` trägt `measured` · `never-started` ·
   `timed-out` · `server-down` · `skipped`, und nur bei `measured` und dem verbrauchten
   `server-down` heißt der Satz noch „repair or escalate". Ein
   unvermessenes Verdikt schickt niemanden auf Fehlersuche in einem Baum, den kein Gate gelesen hat.
10. **Die Arbeit darf nicht schon ABGELEHNT sein** (`server.ts#rejectedReportForLand`, seit
    2026-09-08). Trägt der neueste ENTSCHIEDENE `fleetReport` dieser Arbeit — gefunden über
    `worker.cwd` + `worker.branch`, nicht über das Occupant-Tripel, weil ein Land einen BRANCH
    bewegt — `decision.disposition === "rejected"`, dann 409, und der Satz NENNT Report-Id,
    Ablehnenden und dessen `reason`. **Kein Override an dieser Tür:** die MAIN ist der Prinzipal,
    dessen eigene Tür das Verdikt geschrieben hat; ihr Weg ist „Lane repariert, filet neu, DIESE
    Zeile entscheiden" — eine angenommene Zeile macht die Vorbedingung still. Der Owner behält
    seinen Override an `POST /api/slots/:id/merge` (`{"overrideRejectedReport": true}`, Trail-Zeile
    `land_rejected_report_override`), weil eine Ablehnung nie zweitentschieden wird und ein
    fälschlich abgelehnter Branch sonst für JEDEN Prinzipal unlandbar wäre.
    **Drei Fälle, die ausdrücklich NICHT blocken** (die Vorbedingung ist eng gebaut, weil ein
    Fehl-Nein hier schlimmer wäre als der Befund): KEIN Report (Owner-Pfad, reine Messzeile, Lane
    ohne Program) · eine gefilete, noch UNENTSCHIEDENE Zeile (ein Report ist eine Nachricht, keine
    Zustandsänderung — die gewöhnliche Annahme ist, dass die MAIN den Diff liest und landet, ohne
    „accept" zu drücken) · eine Ablehnung, auf die eine ANGENOMMENE Zeile folgt. Umgekehrt CLEART
    eine unentschiedene Zeile eine stehende Ablehnung nicht: sonst käme jedes „kein Land" mit einer
    weiteren ungelesenen Zeile an dieser Tür vorbei. **Abwesenheit ist kein Beweis:**
    `pruneFleetReports` verwirft entschiedene Zeilen über `FLEET_REPORT_KEEP` — die Vorbedingung
    liest die Zeilen, die der Server noch hält, und behauptet nie, es habe nie ein Verdikt gegeben.
    Anlass, gemessen 2026-09-07: Report `e351772b` war `rejected` („kein Land" im Verdikt selbst),
    dieselben Bytes landeten 87 min später als `522701c`, byte-identisch zum abgelehnten Kandidaten
    — Land-Gate UND Post-Land-Audit waren dabei grün und zu Recht grün: sie beweisen „der Baum
    hält", nie „ein Leser hat die Arbeit angenommen".
11. Lane nicht `done-looking` (`laneWatchSignal`, `MERGE_IDLE_MS`) — lebendig, idle, sauber, ahead.
    Ein Server-Prädikat über Fakten, keine Aussage über die Qualität: die liefert die MAIN, indem
    sie überhaupt ruft. **„Lebendig" heißt hier die FAKTSCHICHT (`agent` alive/unprobed), nicht das
    Automations-Gate `aliveInfo`** (`server.ts#laneSignalView`, `liveness:"fact"`; dieselbe Lesung
    speist die Projektion, die diese Tür nennt): Landen tippt nichts in die Lane-Pane, also entscheidet
    die Work-Prompt-Policy darüber nicht. Gemessen 2026-09-13 an einer pi-zai-Lane (Slot 7,
    `automatable:false`): ruhig, sauber, ahead, und trotzdem jede Antwort `not done-looking (no
    signal)`, weil das Gate `alive:false` lieferte, drei Lands liefen darum über das Owner-Token.
    Watch, auto-③ und Stalled lesen weiter das Gate; eine solche Lane bleibt als Watch-Ziel 409.
12. Nicht inflight — dieselbe Reservierung (`mergeStart`/`mergeInflight`), die die Owner-Route
    hält, plus `commitInflight`. Zwei Türen, ein Job pro Lane.
13. Ungeprüfte Konfliktlösungen in der Lane (die ⏸-Sperre) sind unter `green-only` eine
    ABLEHNUNG, und die Ablehnung NENNT die Sprosse, die sie nähme (`guarded`). Unter `guarded`
    greift stattdessen die bestätigte Konflikt-Bestätigung unten.

### Das verlorene Fast-Forward: `errorReason: "ff-lost"` (Sprosse 11, die Ausnahme)

**Gemessen 2026-09-02, 06:09–07:20 CEST** (Programm `66499a03`, MAIN Slot 4, Lane Slot 8): ein
Self-Land rebaste sauber, das Gate lief GRÜN (110 s Arbeit nach 1838 s Wartezeit am Suite-Mutex),
und dann verweigerte `git merge --ff-only` das Vorspulen, weil inzwischen ein reiner Docs-Commit
auf main gelandet war. `mergeJob` schreibt dafür `status:"error"`, `"error"` steht in
`MERGE_BLOCKING` — und ab da war die Lane **strukturell nie wieder `done-looking`**: der
lane-ready-Watch konnte nicht feuern, und Sprosse 11 antwortete auf JEDEN weiteren Aufruf
`the lane is not done-looking (no signal)`. Der Owner musste landen; Schritt 5 des Programms war
still zu einem Owner-Land degradiert.

Seit 2026-09-03 trägt genau dieses Verdikt eine **getypte, geschlossene** Zusatzangabe:

```
{"status":"error","landed":false,"errorReason":"ff-lost","verify":{"ok":true,…},
 "detail":"rebase ok, but fast-forwarding main failed: … — lane kept"}
```

- **Das Enum ist geschlossen und trägt seit M3 (2026-09-07) ZWEI Werte:** `ff-lost` und
  `dirty-main` (`lane-signals.ts#MERGE_ERROR_REASONS`; der zweite hat seinen eigenen Abschnitt
  unten). `ff-lost` wird an EINER Stelle geschrieben — dem sauberen Land-Zweig in `mergeJob`, den
  ein rotes, übersprungenes oder abgelaufenes Verify und jeder Konflikt gar nicht erst erreichen.
  `detail` bleibt Prosa und wird **nie geparst**: eine umformulierte Prosa-Zeile hätte die Lane
  sonst still wieder blockiert.
- **Nur die Werte DIESER LISTE heben die Blockade auf** (`lane-signals.ts#mergeBlocksLane`): die
  Klausel „no blocked/errored merge (a lost fast-forward is not one)" der drei Prädikate testet
  POSITIV gegen das PAAR `status === "error"` UND Mitgliedschaft in `MERGE_ERROR_REASONS` — nie
  gegen den Grund allein, und seit M3 gegen die LISTE statt gegen ein Literal, damit Loader und
  Prädikat nicht über verschiedene Mengen entscheiden können. Ein `blocked` (auch eines, das einen
  Grund trägt), ein `error` aus einem geworfenen Merge-Lauf, ein rotes Verify, ein ungelöster
  Konflikt, ein **abwesender** oder unbekannter `errorReason` — alle blockieren unverändert.
  Abwesend heißt UNKNOWN, nie „war wohl ein Rennen".
- **Der Loader validiert ihn und datiert genau die alte Schreiberform**
  (`server.ts#withValidErrorReason`): ein persistierter Wert überlebt den Neustart nur, wenn er im
  Enum steht UND auf einem `error`-Verdikt sitzt; sonst wird das FELD fallengelassen (nicht die
  Zeile) und die Lane blockiert wieder. Fehlt das Feld ganz, trägt der Loader `ff-lost` nur dann
  nach, wenn der alte Record vollständig belegt: `status:"error"`, `landed:false`,
  `verify.ok === true` und `detail` in der historischen Form
  `rebase ok, but fast-forwarding <main> failed: <Fehler> — lane kept`. Ein fehlendes, rotes oder
  unbekanntes Verify, ein fremdes Detail, ein fehlendes oder von `false` abweichendes `landed`, ein
  vorhandener ungültiger Grund oder ein anderer Status bekommen keine Ausnahme. Ein bloßes
  Legacy-`error` ist weiterhin UNKNOWN und blockiert.
- **Seit 2026-09-04 ist dieses Verdikt der ZWEITE Ausgang, nicht der erste** (Owner-Entscheid):
  verliert ein sauberes, grün verifiziertes Land die Vorspulung, liest `mergeJob` main neu, rebast
  die Lane auf das NEUE main, **fährt das Gate erneut** und spult wieder vor — bis zu
  `FLEET_LAND_FF_RETRY_ROUNDS` mal (Default 2; `0` ist exakt das Verhalten davor und die
  Rückfalltür). Erst wenn die letzte Runde wieder verliert, steht das Verdikt oben — im Wortlaut
  unverändert, mit einem additiven Zusatz in `detail` und dem Zähler `ffRounds` auf dem Verdikt.
  Drei Dinge daran sind Kontrakt, nicht Implementierungsdetail:
  **(a)** es wird nie ein Baum gelandet, den das Gate nicht gesehen hat — nach jedem erneuten
  Rebase ist der Baum ein anderer, also läuft das Gate erneut, und `verify` auf Verdikt und Note
  ist das der Runde, die GELANDET hat;
  **(b)** ein rotes, übersprungenes oder abgelaufenes Gate in einer Retry-Runde landet nichts und
  schreibt das Verdikt seiner Lage (`resolved`), nie `ff-lost` und nie grün — ein Retry würfelt ein
  Gate nicht, bis es ihm passt;
  **(c)** die volle Kette nimmt den **Suite-Mutex einmal** und hält ihn über alle Runden (die Gate-Läufe
  darin erben ihn über `FLEET_SUITE_LOCK_HELD_BY` statt sich neu anzustellen); die proportionale
  Docs-Kette nimmt ihn auch im Retry nicht. Bekommt eine volle Kette ihn im Budget nicht, wird
  gar nicht wiederholt und `detail` benennt dafür die Maschine, nicht den Baum.
- **Wirkung:** die Lane ist wieder `done-looking`, sobald sie lebendig, idle, sauber und ahead ist;
  der lane-ready-Watch feuert einmal; die Projektion bleibt `REVIEWABLE` und ihr `nextAction`
  benennt weiterhin diese Tür. Ein erneutes `POST /api/self/tasks/:id/land` rebast auf das
  BEWEGTE main, fährt **das volle Gate erneut** und spult vor. Der Progress-Guard (Sprosse 9) ist
  davon unberührt: er greift über `candidateSha`, und ein `error`-Verdikt trägt keinen (nur
  reviewable Verdikte binden die Kandidaten-Identität) — ein rotes Verify oder eine geblockte
  Auflösung auf demselben Kandidaten wird also weiterhin als `no progress` abgelehnt.

### Der schmutzige Haupt-Checkout: `errorReason: "dirty-main"` (M3, seit 2026-09-07)

**Gemessen 2026-09-05, zweimal** (`docs/messungen/2026-09-06-merge-prozess-robust.md` §2.3, §3 M3):
`git merge --ff-only` läuft im Checkout, der `main` hält, und git verweigert das Vorspulen, wenn
dort **uncommittete Änderungen an einer Datei liegen, die der Land schreibt**. Bis M3 kam diese
Absage erst am ENDE: die Lane rebaste, das Gate fuhr die volle Kette (Median 107 s Arbeit hinter
p90 1 784 s Schlange), und das Verdikt hieß `ff-lost` mit einem git-Fehlertext im `detail` — der
falsche Name, denn main hatte sich nicht bewegt, und die Retry-Kette wiederholt so etwas
richtigerweise NICHT. Jede dieser Sekunden bezahlte eine Antwort, die schon vor dem Start feststand.

Seit M3 wird derselbe Fakt **zuerst** gemessen, in zwei git-Reads und ohne Gate:

```
{"status":"error","landed":false,"errorReason":"dirty-main",
 "detail":"main checkout holds uncommitted changes to files this land touches: a.ts, b.ts
           — commit or stash them in the main checkout, then land again — lane kept"}
```

- **Zwei Prüfstellen, ein Schreiber** (`server.ts#dirtyMainStop`): einmal VOR dem Verify-Plan (also
  vor Hold, Gate und Mutex — das ist der ganze Gewinn) und einmal unmittelbar vor
  `advanceIntegration`, weil zwischen beiden Minuten Gate liegen und der Haupt-Checkout einem
  Menschen gehört, der darin arbeitet. Die zweite Stelle läuft **vor** der Vorspulung und damit vor
  dem `ff-lost`-Zweig: ein main, das sich bewegt UND schmutzig ist, wäre sonst als das Rennen
  gelesen worden, und die Retry-Kette hätte ein zweites volles Gate unter dem Mutex gekauft, um bei
  genau diesem Verdikt anzukommen.
- **Nur der saubere Pfad.** Der Konfliktpfad hält vor `advanceIntegration` ohnehin zur Review an;
  dort wäre `dirty-main` eine Aussage über einen fremden Baum, die ungeprüfte Auflösungen verdeckt.
- **Was gemessen wird:** die schmutzige Seite aus `git status --porcelain -z` des Checkouts, der
  main HÄLT (kein Halter ⇒ `branch -f` bewegt eine Ref, kein Baum steht im Weg ⇒ leer, nie
  unbekannt), geschnitten mit `git diff --name-only --no-renames -z <merge-base>..<branch>`.
  `--no-renames` mit Absicht: die Vorspulung muss den neuen Pfad schreiben UND den alten entfernen.
  Die Owner-Merge-Route und `mergeJob` rufen dafür dieselbe `dirtyMainStop`-Funktion; auch eine
  untracked Datei mit einem vom Land angelegten Namen wird auf beiden Wegen verweigert.
- **Eine Sonde, die nicht laufen konnte, mintet nichts.** Ein unlesbarer Status oder Diff gibt
  `null` und der Land läuft wie vor M3 weiter — die Vorspulung selbst fängt den Fall dann immer
  noch. Der Schnitt ist eine Abkürzung, kein neues Tor.
- **`verify` fehlt auf dem Verdikt der ersten Prüfstelle** — es wurde nichts gemessen, und das ist
  Absenz, nicht `null`. Die zweite Prüfstelle trägt das Verdikt, das der Baum verdient hat, plus
  `ffRounds`.
- **Wirkung wie bei `ff-lost`:** der Wert steht in `MERGE_ERROR_REASONS`, also blockiert er
  `done-looking` NICHT (`lane-signals.ts#mergeBlocksLane` testet seit M3 das PAAR aus `status ===
  "error"` und Mitgliedschaft in der Liste, nie einen einzelnen Literalwert). Die Lane hat nichts
  falsch gemacht: sobald im Haupt-Checkout committet oder gestasht ist, geht derselbe Land durch
  dieselbe Tür durch. Ein **abwesender** Grund bleibt UNKNOWN und blockiert.

### Die Nabe hat zuerst zugegriffen: `errorReason: "hub-lost"` / `"hub-unreachable"` (W5d, seit 2026-09-23)

Seit W5d schiedsrichtert die Nabe (`FLEET_HUB_REMOTE`) den Land, und sie tut es **bevor** `main`
lokal bewegt wird: `server.ts#mergeJob` pusht die Lane-Spitze ff-only auf die Nabe, und erst ein
ANGENOMMENER Push lässt `advanceIntegration` und `recordLand` überhaupt laufen. Damit kann ein Land
jetzt von einer Maschine abgelehnt werden, die nicht diese ist — zwei getrennte Fakten, nie einer:

```
{"status":"error","landed":false,"errorReason":"hub-lost","verify":{"ok":true,…},
 "detail":"rebase ok and the gate is green, but the hub took this main first …"}
{"status":"error","landed":false,"errorReason":"hub-unreachable","verify":{"ok":true,…},
 "detail":"… the hub (hub) could not be reached, so nothing decided whether this may land: …"}
```

- **`hub-lost` = der andere Lander war schneller.** Die Nabe hält Commits, die dieser Host nicht
  hat. Der Server holt sie sich daraufhin selbst (`server.ts#catchUpMainToHub`, fetch + ff-only),
  und danach spult die Lane nicht mehr auf `main` vor — also greift **dieselbe** gedeckelte
  Schleife, die ein lokal verlorenes Fast-Forward beantwortet: re-rebase, **Gate neu**, erneut
  anbieten (`LAND_FF_RETRY_ROUNDS`). Erst die letzte Ablehnung wird dieses Verdikt. Es heißt
  ausdrücklich nicht `ff-lost`: die lokale Ref-Bewegung ist hier die FOLGE, nicht die Ursache, und
  wer `ff-lost` läse, suchte einen Direkt-Commit in diesem Checkout, den es nie gab.
- **`hub-unreachable` = es wurde gar nichts entschieden.** Kein Urteil über diesen Baum und keines
  über den anderen Host. Es wird **nicht** wiederholt: dieselbe unerreichbare Nabe ein zweites Mal
  zu fragen kostet den einen Suite-Mutex dieser Maschine und ändert nichts. Die Lane bleibt stehen,
  das nächste ⏫ nimmt sie, sobald die Nabe antwortet.
- **Die Unterscheidung ist getypt, nicht geraten** (`server.ts#HubPushResult.kind`): git schreibt
  `! [rejected]` auf die Ref-Zeile und sonst nirgends; alles andere — inklusive eines von uns
  GETÖTETEN Pushes, der per Definition keine Antwort bekam — ist `unreachable`. Unbekanntes fällt
  bewusst auf die vorsichtige Seite: `rejected` ist der einzige Wert, der ein weiteres volles Gate
  bezahlt, und den vergibt nur eine gemessene Ablehnung.
- **Ohne `FLEET_HUB_REMOTE` existiert beides nicht.** Kein Push, kein `hubPush`-Feld, kein neues
  Verdikt — der Ein-Host-Pfad ist byte-gleich zu vor W5d.
- **`hub-only` = die Nabe hat angenommen, dieser Host konnte nicht folgen** (seit 9e587653).
  Nach dem Gate und unmittelbar vor dem Push liest `mergeJob` den Integrations-Ref erneut. Hat er
  sich bewegt, pusht dieser Versuch nichts und die begrenzte ff-Retry-Schleife rebast und prüft den
  neuen Baum. Ein Direkt-Commit oder ein schmutzig gewordener Checkout **nach dieser Ref-Prüfung**
  und vor dem lokalen `advanceIntegration` kann das Fast-Forward noch scheitern, nachdem die Nabe
  die Lane-Spitze angenommen hat. Das Verdikt stoppt sofort, ohne weitere
  Runde, und nennt beide Shas im `detail` (plus Trail-Zeile `land_hub_only`) — ein Reparaturfall
  für einen Menschen; der Server setzt nichts zurück und verwirft keinen Commit:
  ```
  {"status":"error","landed":false,"errorReason":"hub-only","verify":{"ok":true,…},
   "detail":"REPAIR CASE — the hub (hub) accepted this land as <sha> on <sha>, but … Hub main=<sha> · local main=<sha> …"}
  ```
- **Ein Repo ohne Remote unter diesem Namen hat ebenfalls keine Nabe** (seit 5857e934,
  `server.ts#hubRemoteMissing`): der Land läuft lokal wie vor W5d, die Note trägt
  `hubSkipped {remote, reason:"no-remote"}` statt `hubPush`. Ein vorhandener, aber unerreichbarer
  Remote bleibt `hub-unreachable`.
- **Wirkung wie bei `ff-lost`:** beide Werte stehen in `MERGE_ERROR_REASONS` und blockieren
  `done-looking` nicht. Die Lane ist sauber, ahead und grün; sie hat nichts falsch gemacht.
- **Nicht betroffen:** `confirm-land` und die Boot-Nachholung. Beide bewegen `main` zuerst und
  pushen danach in `recordLand` wie vor W5d — sie schiedsrichten nicht, und ihr abgelehnter Push
  bleibt ein rotes `hubPush`-Feld auf der Land-Note.

### Der Schalter `squash`: ein Commit je Land (a9629daa, Default seit 2026-10-11)

Owner (08.10.): Am Ende soll die ganze Session ein Commit sein; und 10.10. ~21:0x: ab da
wesentlich weniger Commits landen, und die Commits in der Form, in der sie landen, sorgfältig
beschreiben und benennen. Die Ebene ist der LAND, nicht der Lane-Commit:
**jeder gated Land landet als ein Commit S** über `mainBefore`, auch eine Lane mit nur einem Commit
(`server.ts#planSquashLand`, `#moveSquashLand`, Entwurf `docs/design/live-bau-profil-2026-10.md` §3).
Lane-Commits sind frei und bleiben unter `lane-history`. **Die Ausnahme ist `{"squash":false}`:**
dann landet die Serie unverändert, und die `fleet/land`-Note trägt `squashOff: "switch"`. Ein leerer Body
und `{"squash":true}` sind derselbe Land (`server.ts#LandSwitches`: `squash` ist `null`, wenn der
Aufrufer nichts nennt). Dieselbe Regel gilt an beiden Türen: die MAIN mit
`POST /api/self/tasks/:id/land`, und der Owner mit ⏫ (`POST /api/slots/:id/merge`), dessen Body das
Zahnrad im Board füllt (Owner 09.10.). Die Antwort beider Türen nennt `squash: true|false`.
⏫ liest nur `squash` und `keep` mit derselben Typprüfung wie
`server.ts#landSwitchesFrom` (Nicht-Boolean = 400), weil sein Body auch `confirm`, `reverify` und
`overrideRejectedReport` trägt.

- **S** = `git commit-tree H^{tree} -p mainBefore`. H ist die Spitze, die das Gate gemessen hat, und
  weil S^{tree} = H^{tree} ist, gilt das Gate-Verdikt für S unverändert. Es gibt also keinen zweiten
  Gate-Lauf, und übernommene grüne Helfer-Jobs bleiben über `treeSha` gültig.
- **Betreff** `<typ>(<bereich>): <taskId> — <erster Satz aus ZIEL>`. Typ und Bereich kommen aus dem
  jüngsten Lane-Betreff dieser Form, dessen Typ nicht `docs`, `chore` oder `test` ist
  (`server.ts#SQUASH_MINOR_TYPES`); trägt die Serie nur solche, aus dem jüngsten dieser Form, sonst
  `feat`. Eine Lane, die mit ihrem Docs-Commit schließt, heißt also nach ihrer Arbeit. Ohne Karte nimmt er den ersten Satz der ersten
  Zeile des Zeilentexts. **Body:** der jüngste `complete`-Report dieser Belegung, den die MAIN, der
  Owner oder sein Delegierter **angenommen** hat (`decision.disposition` = `accepted`, kein Regel-Urteil
  wie `superseded`) und den noch kein Land verbraucht hat (`server.ts#squashReportFor`). Ein neuerer
  unentschiedener Report zählt nicht. Fehlt ein angenommener Report, steht dort
  `kein angenommener Report`. Darunter `Lane-Commits (N, erster..letzter):` mit Kurz-Sha und Betreff je Zeile, dann jede
  verschiedene `Co-Authored-By`-Zeile der Serie in der Reihenfolge ihres ersten Auftretens.
- **Die Serie bleibt erreichbar** unter `refs/fleet/lane-history/<branch>/<n>`. `<n>` zählt die
  Squash-Lands des Branches, und dieser Ref wird nie zur Nabe gepusht.
- **Der Branch steht VOR dem Fast-Forward auf S.** Er geht per Compare-and-swap von H auf S, im
  eigenen Repo der Lane. Der Baum ist identisch, Index und Working Tree bleiben unberührt. Erst danach
  laufen Nabe, `advanceIntegration` und `recordLand` unverändert. Das ist kein Rebase, und es liegt
  vor dem Fast-Forward. Verliert der Land die Vorspulung, rebast die Retry-Runde nur noch S.
  Endet er mit `ff-lost`, steht die Lane auf S. Der nächste Land erkennt S daran, dass sein Body die
  Liste der jüngsten `lane-history`-Serie trägt, und übernimmt die Nachricht von S unverändert:
  derselbe Betreff und Body (der angenommene Report, den der erste Land-Aufruf verbraucht hat, und
  die ursprünglichen Lane-Commits). Baum, `lane-history/<n+1>` und Note entstehen wie bei jedem
  Squash (`server.ts#planSquashLand`).
- **Die `fleet/land`-Note** trägt `squash {from: H, commits: N, ref}`. In `lane-outcomes.jsonl`
  zählt `commitCount` die N Lane-Commits vor der Zusammenfassung; `headSha` und `mainAfter` sind S.
- **Hat die Lane einen Commit**, wird auch er neu geschrieben: derselbe Baum, Betreff und Body wie
  oben, `Lane-Commits (1, <sha>)`, die Serie unter `lane-history`. Ohne Commit gibt es nichts zu landen.
- **Trägt die Serie einen Merge-Commit**, landet sie unverändert, denn ein Squash schnitte die
  gemergte Seite vom Ziel ab. Die Note trägt dann `squashOff: "merge-in-series"` (bei
  `{"squash":false}`: `squashOff: "switch"`).
- **Das Lane-Dossier** (`server.ts#laneDossier`) liest die EIGENEN Commits einer Squash-Lane über
  `squash.from` der Land-Note, nicht über `headSha`, das S ist.
- **Ein Confirm** einer geprüften Konfliktlösung (`guarded`-Sprosse an der Self-Tür, `confirm` an ⏫)
  landet den geprüften Kandidaten so, wie er geprüft wurde, also **nicht** als S. Ein ausdrücklich
  genanntes `{"squash":true}` verweigert er mit 409, statt es still fallen zu lassen; der Default
  ohne Schalter geht durch. ⏫ mit `reverify` misst nur und verweigert `squash:true` ebenso.
- **Eine bereits gemergte Lane an ⏫** hat keine Serie mehr: `squash` ändert dort nichts.

```
{"status":"error","landed":false,"errorReason":"lane-moved","verify":{"ok":true,…},
 "detail":"the lane committed after its gate: <branch> is at <sha>, not the gated <sha> — nothing was squashed or landed, lane kept; …"}
```

- **`lane-moved` = die Lane hat committet, während ihr Gate lief.** Das Compare-and-swap verweigert,
  der History-Ref wird zurückgenommen, und main hat sich nicht bewegt. Bei einem Commit ohne
  Squash wird dieselbe Frage als Lesung gestellt. Der Wert steht in `MERGE_ERROR_REASONS` und
  blockiert `done-looking` also nicht: die Lane hat weitergearbeitet, was eine Live-Lane tut, und
  derselbe Land auf ihrer neuen Spitze geht durch dieselbe Tür.

### Der Schalter `keep`: landen und weiterlaufen (bc9d0a79, seit 2026-10-09)

Ein Live-Worktree landet mehrmals, über Tage, ohne neue Zeile und ohne neuen Worktree
(`docs/messungen/2026-10-07-live-worktree-konzept.md` §7, Schnitt 4). Mit `{"keep":true}` läuft
der Land mit **demselben** Gate, **derselben** `fleet/land`-Note und **demselben** Post-Land-Audit.
Danach (`server.ts#landLane`, Parameter `keep`):

- **Worktree, Slot, Branch und die Zeile bleiben stehen**, und die Zeile bleibt `sent`. Die
  Outcome-Zeile, die Notizen, die Land-Watch der MAIN und das Merge-Ereignis sind die eines Lands.
- **`worktree.baseSha` wird `mainAfter`.** Ein späterer Land, eine Outcome-Zeile oder ein Teardown
  rechnet sonst gegen den ersten Fork.
- **`mergeLast` wird geleert** (`mergeJob#record`): der Land hinterlässt kein Verdikt an der Lane.
  Die Trail-Zeile `merge_verdict`, die Note und die Outcome-Zeile halten den Land fest.
- **Kein Rebase danach:** der Land war ein Fast-Forward, also IST der Lane-HEAD das neue main.
  Zusammen mit `squash` steht der Branch schon vor dem Fast-Forward auf S, und der nächste Land
  fasst nur die Commits seit S zusammen.
- **Der nächste Land derselben Zeile** braucht einen neuen Commit; derselbe Kandidat trägt die Note
  und wird mit `already landed` abgelehnt. `landReadyRows` nennt die Zeile erst nach einem
  **frischen** `complete`-Report wieder, weil der alte vom Land verbraucht ist (`landCalledAt`).
- **Phase:** Eine `sent`-Zeile mit `landed`-Outcome projiziert `RUNNING`, solange nichts Neues ahead
  ist, und `REVIEWABLE`, sobald ein neuer Commit done-looking ist. Den verbrauchten Report liest R11b
  nicht als offene Behauptung (`server.ts#newestLaneReportFor`); ein frischer `complete` über nichts
  Neuem bleibt der Widerspruch.
- **Der automatische Lane-Close** schließt eine solche Lane nicht: jeder Report ist von einem Land
  verbraucht, und sie wartet auf ihre nächste Tranche (`server.ts#laneAutoCloseRefusal`).
- **Erst ein Land ohne `keep`** (oder ein Kill) schließt die Lane und setzt die Zeile auf `done`, so
  wie jeder Land bisher.
- **Zwei Türen setzen `keep`:** die Self-Tür der MAIN und ⏫ (`POST /api/slots/:id/merge`, gleiche
  Typprüfung, siehe §squash). ⏏ (`POST /api/slots/:id/land`) landet bereits gemergte oder gepushte
  Arbeit, und dort muss main nicht der Lane-HEAD sein: ⏏ verweigert `keep` und `squash` mit 409,
  statt die Schalter still fallen zu lassen. Aus demselben Grund verweigert ⏫ `keep` bei einer
  bereits gemergten Lane. Die Confirm-Arme (`guarded` an der Self-Tür, `confirm` an ⏫) und ⏫ mit
  `reverify` verweigern `keep` und ein genanntes `squash:true`.

### Wohin das Verdikt geht: an den, der gelandet hat (seit 2026-09-04)

`merge_verdict` im Audit-Trail trägt aus dem einzigen `mergeJob#record`-Schreibort immer
`verifyOk` (`true`, `false`, `null`) und `stopKind` (`conflict`, `red`, `unmeasured`, `review`,
`null`). Ein rotes Verify auf sauberem Rebase bleibt `status:resolved`, wird aber als
`verifyOk:false, stopKind:red` gezählt. Wenn ein konfiguriertes Audit-Kommando seine Repo-Voraussetzungen
nicht erfüllt, schreibt der Land-Pfad eine `post-land-audits.jsonl`-Zeile mit `result:not-applicable`;
die Lane sieht dann
`postlandAudit:false` auf `GET /api/self/gate`.

**Gemessen am 2026-09-04:** genau das `ff-lost`-Verdikt von oben wurde in die **LANE**-Pane
gepastet. Die Lane las es als Arbeitsauftrag und fuhr ihre komplette Verify-Kette neu — je ~10 min
auf dem EINEN Suite-Mutex dieser Maschine, an einer einzigen Zeile sechsmal an einem Tag, dreimal
davon durch `ff-lost`. Der Empfänger war falsch: bei einem Self-Land hat eine **Program-MAIN** den
Land ausgelöst, nicht die Lane.

Seit `server.ts#deliverMergeVerdict` den `actor` des Laufs kennt, folgt der Empfänger dem
**Auslöser**:

- **`actor.kind === "main"`** (diese Tür) ⇒ das Verdikt geht an den MAIN-Slot, und die **Lane
  bekommt NICHTS**: kein Paste, keine `history`-Zeile, keine Prompt-Journal-Zeile. Genau dieses
  Schweigen ist der Zweck.
- **`actor.kind === "owner"` / `"unknown"`** ⇒ unverändert die Lane-Pane, byte-identisch wie vorher.
- **Die Identitätsfrage ist auf der MAIN-Seite eine ANDERE** (`server.ts#mainVerdictReceiver`) und
  nicht die kopierte Lane-Prüfung: Program existiert und ist `active` · die Bindung nennt noch
  dieselbe Occupation · der Slot ist nicht recycled · dieselbe Session (`sessionId` DIREKT
  verglichen, wie an der Landtür: zwei `null` sind ein Treffer, ein `null` auf einer Seite nicht).
  Fällt eine der vier Fragen, **fällt das Verdikt NICHT auf die Lane zurück** — es ist unzustellbar,
  bleibt auf dem Merge-Status lesbar und wird als `merge_verdict_undeliverable` mit dem Grund
  protokolliert. Ein Lane-Fallback wäre genau der Paste, den der Schnitt abschafft.
- **Ausnahme Nachfolge** (`server.ts#mergeVerdictSuccessorOf`, gemessen 2026-09-13: ein rotes Verdikt
  der per `succeed` abgelösten MAIN buchte zweimal `receiver-gone`): nennt die Bindung nicht mehr die
  fragende Occupation, geht das Verdikt an die LEBENDE gebundene MAIN, wenn die Program-Lineage
  eine UNGEBROCHENE `succeed`-Kette von der fragenden Holding bis zur aktuellen Bindung trägt.
  `verdictDelivery.receiver` nennt dann die Nachfolgerin, `merge_verdict_sent` sagt
  `successor of slot N by succeed`. Owner-Kill (`retire`), Rebind oder ein Kill irgendwo in der
  Kette ⇒ weiter `receiver-gone`; ein recycelter Slot ist kein Lineage-Eintrag.
- **Persistiert**, weil der eine gebundene Retry aus `tickWatches` keinen Job-Frame hat, aus dem er
  einen Actor erben könnte: `MergeLast.verdictTo` hält Slot, Program, Task und die Occupation neben
  `verdictDelivery`. Der Loader (`server.ts#withValidVerdictTo`) liest ihn in der Disziplin von
  `loadLandActor` — eine halbe Attribution wird nie repariert, sondern ganz verworfen; und
  **abwesend heißt LANE**, was jede vor diesem Feld geschriebene Zeile ohnehin bedeutet.
- **Unverändert:** Text und Art des Verdikts, der Deckel von zwei Versuchen, und die Gate-Liste —
  auch die MAIN-Pane hat Liveness-, blocked-screen- und Idle-Gate. Prosa in eine Pane ohne Agent
  dahinter ist ein Shell-Kommando.

Ist ein nicht gelandetes Merge-Verdict wegen einer fehlenden MAIN eines aktiven oder gerade
abgeschlossenen Programs `receiver-gone`, nennt `merge_verdict_undeliverable` die Eskalation.
Eine eindeutig lebende, per Label erkannte Orchestratorin erhält einmal einen sofortigen Hinweis
mit Branch, Verdict-Art, Lane-Slot und Program-ID. Der Hinweis zeigt auf den lesbaren Merge-Status
und erteilt kein Recht; er ist weder ein Lane-Fallback noch ein neues Land-Urteil. Ohne eindeutige
Orchestratorin steht `escalation none` in der Audit-Zeile. Weitere Verdict-Versuche wiederholen
einen zugestellten Hinweis nicht.

### Die Identität ist sichtbar, bevor die Tür sie prüft (V1a)

Sprosse 2 oben ist die einzige, die eine Session **an ihrer Identität** abweist — und genau dieser
Zustand war von außen unsichtbar. Beide Program-Sichten zeigten `occupancy: "live"` (die Pane hält
den gebundenen Slot ja), während jedes Self-Land derselben MAIN bereits abgelehnt wurde; die
Ablehnung stand nur in ihrer eigenen Pane. Seit V1a projiziert EIN gemeinsamer reiner Helfer
(`server.ts#programHealth`) beide Hälften auf die vorhandene Owner-Sicht —
**`GET /api/programs` (Owner)** —
als EIN additives Feld je Program:

- `health.occupancy` — `live` · `stale` · `unbound`. **Hier wohnt seit V1a die frühere Top-Level-
  `occupancy`**; die Regel selbst (`server.ts#programOccupancy`) ist unverändert. Zwei Kopien eines
  abgeleiteten Feldes auf einer Zeile sind zwei Antworten, die auseinanderlaufen — es gibt jetzt
  genau eine.
- `health.sessionIdMatch` — `exact` · `divergent` · `unknown`. **Nur beim live gebundenen Occupant**
  wird verglichen; `stale` und `unbound` ergeben `unknown`, weil eine tote Bindung einen Occupant
  nennt, der weg ist, und ein Vergleich gegen dessen Nachfolger eine Frage beantwortete, die
  niemand gestellt hat. Der Vergleich ist **keine neue Regel**: `server.ts#sessionIdMatchOf` ist der
  eine Ausdruck, den auch `server.ts#boundProgramForMain` und `ProgramExecutionView` lesen.

**Es ist kein Land-Urteil und darf nie als eines gelesen werden.** Die Tür vergleicht die beiden
Werte DIREKT — beide `null` ist für sie ein exakter Treffer, ein `null` auf nur einer Seite eine
Ablehnung; hier heißen beide `unknown`. Und sie verlangt zusätzlich ein `active` Programm, dass das
Program der gelandeten ZEILE eines der gebundenen ist (§Bindung), und eine Policy — nichts davon sieht
diese Projektion an. Sie meldet IDENTITÄT; die Autorität bleibt, wo sie entschieden wird. Zwei
Programme auf derselben Okkupation (eine MAIN je Projekt): das Zustellbudget (V1b) ist dasselbe
bekannte Budget auf beiden, als geteilt benannt; `health` ist pro Bindung wohldefiniert.

**Reine PROJEKTION:** nichts wird geschrieben, nichts persistiert, pro Request neu gerechnet — wie
`occupancy` und das Rückweg-Budget daneben, weil der Occupant zwischen zwei Reads sterben kann.
Beweise: `e2e/programs.ts` (alle drei Arme an der vorhandenen Divergenz-Fixture — `divergent` ist
dasselbe Wort, das die Tür meldet —, die Twin-Fixture, der stale-Arm, und die Byte-Gleichheit von
`health` auf der Owner-Sicht).
Auf dem Board zeigt `src/client.ts#programHealthState` die Identitätshälfte auf JEDER Zeile
dauerhaft — vier Zustände, `unreadable` als vierter, weil eine Zeile ohne lesbaren Record kein
Treffer ist.

### Die `guarded`-Sprosse: eine aufgelöste Konfliktlösung bestätigen

Owner-Policy 2026-08-23: Ein Konflikt ist Arbeit der MAIN. Sie prüft beide Seiten, wählt eine
Auflösung oder gibt sie in Auftrag, hält `conflicted`, `resolvedBy`, `repairRounds` und `candidateSha` fest,
läuft die maßgebliche Prüfung frisch auf dem aufgelösten Kandidaten, liest den Diff und landet, wenn er
frisch und grün ist. `conflicted:true` allein hält nie eine Beförderung auf.

Heute endet eine Auflösung als `status:"resolved", landed:false`, und nur das Owner-Confirm des
Boards landet sie. Unter `guarded` darf die GEBUNDENE MAIN denselben Schritt für die eigene Zeile
tun. Es gibt dafür **keine zweite Merge- oder Land-Implementierung**: es ist dieselbe Funktion
(`confirmResolvedCandidate`), die das Board ruft, mit genau drei Unterschieden —

| | Board-⏸ (`byHuman:true`) | MAIN unter `guarded` |
| --- | --- | --- |
| Verify | wird als `stale` MARKIERT, nie neu gefahren | wird FRISCH auf dem Kandidaten gefahren |
| Landet bei | nur über einem aufgezeichneten `ok:true` (seit `578e8975`; Rot/unbekannt → 409) | **ausschließlich frisches `ok:true`** |
| `confirmedByHuman` | `true` | `false` (wer es war, steht auf dem Actor-Rail) |

**Sie läuft im HINTERGRUND** wie der Merge-Job und aus demselben Grund: ein frischer `runVerify`
kann die Maschine für die volle Suite-Laufzeit halten. Die Antwort ist sofort
`{running:true, confirm:"resolved-candidate", candidate, resolution:{conflicted,resolvedBy,
repairRounds}, watch:{kind:"merge",target}}` — der Ausgang kommt über das merge-terminal-Event.

**Sie ist PRO KANDIDAT verbraucht.** Ein frisches Rot landet nichts und lässt das Verdikt stehen
(inkl. `conflicted`/`resolvedBy`, damit die ⏸-Sperre gegen einen späteren gewöhnlichen Merge-Lauf
weiter steht) — der *identische* nächste Ruf kauft dann keinen zweiten Suite-Lauf, sondern fällt in
den Progress-Guard (Punkt 9). Der Marker ist memory-resident: ein Neustart erlaubt eine weitere
frische Prüfung, er kann nie etwas Ungeprüftes landen. **Keine Attention wird geöffnet** — was bei
einer roten Bestätigung zu tun ist, ist das Urteil der MAIN; die fünf Eskalationsklassen sind es,
die zur Attention gehen.

**Die Note eines so gelandeten Kandidaten trägt** `conflicted`, `resolvedBy`, `repairRounds`,
`resolverRuns`, `candidateSha`, das FRISCHE Verify-Ergebnis und `confirmedByHuman:false`. (Ein Land
des SAUBEREN Pfades trägt keines dieser Felder, aber seit 2026-09-04 `ffRounds`, sobald es die
Vorspulung mindestens einmal verloren und den Zug wiederholt hat — fehlt das Feld, gelang es im
ersten Anlauf.)

`resolverRuns` ist seit 2026-09-06 die EINZIGE Stelle, an der ein Ledger dieses Repos das MODELL
eines Konflikt-Resolvers nennt: eine Zeile pro Worker-SPAWN, in Spawn-Reihenfolge (der Resolver,
dann jede Repair-Runde, die den Worker wirklich rief), je
`{worker:"merge"|"repair", model, backend?, status, ms, conflictedFiles}`. `status` ist die
NARRATIVE des Workers, nie das Urteil von git — `rebased|repaired|blocked|unparseable|error`, wobei
`unparseable` eine Antwort ohne ihren JSON-Kontrakt zählt und `error` einen Spawn, der warf oder
`FLEET_MERGE_TIMEOUT_MS` sprengte (dann ist `model` der, der gelaufen WÄRE, und nichts sonst auf der
Zeile ist beobachtet). `conflictedFiles` ist die ZAHL der Konfliktdateien, nicht die Liste — die
steht schon einmal als `conflicted` auf der Note. Dieselben Zeilen stehen in
`lane-outcomes.jsonl` (`LaneOutcome.resolverRuns`), weil „welches Modell hat die Zeilen der Lanes
gewählt, die später revertet wurden" eine Frage über LANES ist und die Note an einem COMMIT hängt.
**Abwesend, nie `[]`**: ein sauberer Rebase spawnt keinen Worker, und „kein Worker lief" ist ein
anderer Satz als „ein Worker lief null mal". Aggregiert liest `./state.sh` sie unter „land health"
(`resolver: N runs … · first-try k/M`).

**Quer zu beiden Pfaden, seit W5b:** `hubPush` kann auf der Note JEDES Lands stehen, das `main`
bewegt hat — der Push haengt im Choke-Point (`server.ts#recordLand` ruft `server.ts#pushLandToHub`),
durch den sauberer Auto-Land, Owner-Confirm und Boot-Nachholung gleichermassen laufen.
`{ok:true, remote, sha}` heisst: der gelandete Commit liegt ff-only auf der Nabe;
`{ok:false, remote, reason}` (git-Stderr, auf 500 Zeichen) heisst: er liegt nur auf dieser Maschine.
**Fehlt das Feld, war kein `FLEET_HUB_REMOTE` gesetzt — nie „der Push ging gut".** Ein rotes
`hubPush` faellt das Land nicht: `verify` und `landed` bleiben, was sie waren, und es gibt weder
Retry noch Rebase gegen die Nabe. Begruendung und Beweis:
`docs/dual-host-topologie-entscheidung-2026-09-05.md` §6.

### Re-Verify: denselben gehaltenen Kandidaten neu messen (Owner-Route)

Gemessene Lücke (Orchestratorin 2026-10-02): Lane 0A (Slot 24) stand 01:32 auf
`resolved` / `resolvedBy:"author"` / `verify.ok:false`, und das Rot war FREMD (Pins E9/E10, 01:33
außerhalb der Lane behoben). Danach hielt jeder `POST /api/slots/24/merge` im ⏸-Guard
(`server.ts#carriedFromPendingVerdict`: Auflösung + Ziel noch Vorfahr), und jedes Confirm
verweigerte das aufgezeichnete Rot (`server.ts#confirmResolvedCandidate`, `578e8975`). Neu messen
ging erst, als das Ziel 02:17 durch ein fremdes Land weiterzog.

Die Tür dafür ist **`POST /api/slots/:id/merge` mit `{"reverify":true}`** (Owner-Token), neben
`{"confirm":true}` und nie zusammen mit ihm (400). Sie fährt das Gate über den Kandidaten, den das
Verdikt schon gebunden hat — kein Rebase, kein Land, die Auflösung bleibt unangetastet — und schreibt
das Ergebnis als neues Verdikt (`server.ts#reverifyRefusal`, `server.ts#reverifyJob`):

| Lage | Antwort |
| --- | --- |
| Verdikt `resolved` mit Auflösung, Verify nicht grün, Ziel unbewegt, gleiche `candidateSha` + `diffHash` | `{running:true, reverify:true, candidate}`; Ausgang über `GET …/merge` und das merge-terminal-Event |
| frisch GRÜN | Verdikt bleibt `resolved` (die Auflösung wartet weiter auf Review), jetzt mit `verify.ok:true` — das **bestehende** `{"confirm":true}` landet es |
| frisch ROT oder unbekannt | weiter gehalten, neues Verdikt mit neuem `at` und neuer Messung |
| Lane-Tip oder kanonischer Diff weicht ab | 409 `status:"stale"`, nichts gemessen, Verdikt unverändert |
| Ziel hat sich bewegt | 409 — der ⏸-Hold ist verfallen, ⏫ rebaset und misst neu |
| keine Auflösung im Verdikt / Verify schon grün / kein Verify / keine Identität | 409 mit dem Satz, welche andere Tür gilt |

Jede Messung schreibt eine `merge_verdict`-Zeile mit `reverify:true`; eine Verweigerung schreibt
keine. Kein Tick ruft die Tür: sie ist ein Owner-Akt, und ein Confirm landet weiterhin nie ein
nicht-grünes Verify. Ändert sich der Kandidat oder das Ziel WÄHREND des Laufs, wird die Messung
verworfen und das alte Verify bleibt stehen.

**Warum nicht an der Program-MAIN-Land-Tür** (`POST /api/self/tasks/:id/land`): die MAIN nimmt einen
anderen Pfad. Unter `green-only` darf sie eine Auflösung gar nicht bestätigen — neu messen öffnete
ihr nichts. Unter `guarded` IST ihr Confirm schon ein frisches Re-Verify (`byHuman:false`), einmal pro
Kandidat (`selfConfirmSpent`); dieser Deckel ist der Schutz gegen Zyklen über identischen Bytes, und
der Server kann ein fremdes Rot nicht von einem echten unterscheiden. Nach einem fremden Rot
eskaliert die MAIN also an den Owner, der diese Tür fährt und danach bestätigt.

Beweis: `e2e/merge.ts#reverifyHeldCandidate` (erzwungenes Fremd-Rot per Flag-Datei, die Lücke vor der
Tür, 409 für einen abweichenden Kandidaten und ein bewegtes Ziel, Rot gehalten, Grün → Confirm
landet genau den Kandidaten).

### Aktor-Provenienz: wer den Integrations-Branch bewegt hat

Bis 2026-08-23 beantwortete die `fleet/land`-Note nur `confirmedByHuman` — ein Land, das eine
Session durch Lesen von `fleet.json` und Ruf der OWNER-Route gemacht hat (einmal gemessen,
`9cc8b1e`), war im Register BYTE-IDENTISCH mit einem Owner-Akt vom Board. `LandProvenance.actor`
schliesst genau das: nicht den Zugriff auf das Token, sondern die Unfähigkeit des Registers, die
Aktor-KLASSE überhaupt zu benennen.

**Drei Arme, und der dritte ist kein Default:**

- `{kind:"owner", via:"cookie"|"bearer"|"query", suspect?}` — `via` ist der Token-KANAL, den
  `tokenFrom` ohnehin schon gelesen und dann weggeworfen hat: das Board schickt das Cookie, ein
  Skript Bearer. `query` kommt nicht mehr vor: das Token in der Adresse gilt nur für den Login auf `/`.
- `{kind:"main", slot, program, task, sessionIdMatch}` — die Self-Route. `sessionIdMatch` wird hier
  BERICHTET, obwohl die Route auf dem exakten Triple GATET: die Note ist ein Record, und ein Record,
  der die Tatsache fallen liesse, zwänge eine spätere Prüfung, sie aus einem inzwischen recycelten
  Slot zu rekonstruieren.
- `{kind:"unknown", why}` — erreichbar aus GENAU EINER Stelle: einem Land-Intent-Marker eines
  Binaries, das das Feld noch nicht kannte, beim nächsten Boot wiederhergestellt. Dort einen Owner
  zu erfinden wäre exakt die Unwahrheit, gegen die dieser Typ existiert.

**Das Feld ist PFLICHT, nicht optional.** Ein optionales Feld wäre genau bei dem Land abwesend, das
niemand zuordnen wollte. Es steht auf drei Trägern, weil jeder einen anderen Leser bedient: die
`fleet/land`-Note (reist mit dem Commit), `LaneOutcome.landedBy` (die Frage „welche Lands hat eine
Program-MAIN gemacht" ist eine Frage über LANES), und die Trail-Zeile `land_actor` (überlebt ein
Repo, das nie jemand klont). Geschrieben in `recordLand` — dem einen Choke-Point, durch den JEDES
main-BEWEGENDE Land läuft.

**Der `suspect`-Flag, eng gefasst:** ein Owner-Token-Merge über `bearer`/`query` auf einer Lane,
deren Zeile zu einem Program mit LEBENDER gebundener MAIN gehört ⇒
`actor.suspect:"owner-token-outside-board"` + Audit-Zeile `owner_token_ambient_use`. **Das Land
läuft weiter** — die eigenen Skripte des Owners nutzen Bearer. Der Cookie-Kanal des Boards wird nie
geflaggt (als Gegenprobe geprüft), sonst zählte der Flag jedes gewöhnliche Owner-Land mit.

**Dieselbe Messung liegt seit 2026-09-05 auf `POST /api/post-land-audits/adjudicate`.** Ein Urteil
über ein rotes Tier-2-Audit war auf der Adjudikations-Schiene byte-identisch, egal ob der Owner es
am Board fällte oder ein Skript mit dem aus `fleet.json` gelesenen Token. Neue Zeilen tragen
`actor:{kind:"owner",via,suspect?}`, aus demselben `tokenChannel(req)` wie der Land-Pfad. Der
`suspect`-Flag ist hier genauso eng: `via !== "cookie"` UND ein Cover des beurteilten Audits gehört
über das Outcome-Ledger (`programsForAuditRow`, Join `repo`+`branch`+`mainAfter` — nie über den
Branch allein) zu einem AKTIVEN Program mit LEBENDER gebundener MAIN; dann zusätzlich die
Trail-Zeile `owner_token_ambient_use`. Das Urteil läuft weiter, wie das Land weiterläuft.

**Ein Unterschied zum Land ist Absicht:** dort ist `actor` PFLICHT, hier OPTIONAL. Jede
Adjudikation, die vor dieser Schiene geschrieben wurde, und jede `by:"backfill"`-Zeile hat keine
Antwort — und der Loader (`adjudicationsByAudit`) liest das Feld nur bei VORHANDENEM Key. Ein
fehlender Key kommt ohne Feld zurück, nie als `cookie` und nie als `loadLandActor`s
`unknown`-Arm: „diese Zeile kann es nicht sagen" ist etwas anderes als „unlesbar".

**VERHINDERUNG ist als UNSUPPORTED klassifiziert, und zwar ehrlich:** jede Session auf diesem Host
läuft unter der Owner-uid, und `fleet.json` ist 0600, aber same-uid lesbar aus jedem Worktree.
Akquise zu stoppen bräuchte Host-Sandboxing, das der Owner ausgeschlossen hat. Was existiert, ist
ein Register, das die Klasse BENENNEN kann — nie eine Schranke.

**Trail:** ein Start schreibt `self_land_start` (Slot, Zeile, Program, Lane, Kandidat, Sprosse) —
die einzige Zeile, die sagt, dass eine MAIN GEFRAGT hat, auch wenn das Gate danach rot war. Keine
Ablehnung schreibt sie (in `e2e/programs.ts` als Gegenprobe geprüft).

### `nextAction` in der Program-Execution-Sicht

`GET /api/self/program-execution` trägt je Zeile neben `phase` jetzt `nextAction: string | null` —
abgeleitet, nirgends gespeichert, und ein ZEIGER, keine Note. Er sagt, welche Tür von dort aus die
nächste ist, nie ob die Arbeit gut ist (dieselbe Linie, die `program-phase.ts` für `phase` zieht;
in `e2e/pins.ts` als Regel über die Quelle gehalten). `null` ist eine echte Antwort und heißt „zu
dieser Zeile gehört gerade keine Tür".

| phase | nextAction |
| --- | --- |
| READY (`pending`) | `release → POST /api/self/tasks/:id/release` |
| READY (`queued`) | der Dispatch-Tick startet sie; keine Tür |
| REVIEWABLE **mit** Promotion (≠ `off`) | `inspect the diff, then land it yourself → POST /api/self/tasks/:id/land` |
| REVIEWABLE **ohne** Promotion | der Owner landet vom Board — und der Satz sagt warum |
| REVIEW_PARKED | Candidate-ID und `POST /api/lanes {repo:<program repo>,attach:<worktree path>}` zum Resume |
| INTEGRATING | `{kind:"merge"}` abonnieren und den Ausgang dort lesen |
| OWNER_GATE | eine offene Frage wartet auf den Owner |
| RUNNING · CONTINUE · UNKNOWN | `null` |

### `authority.lineage` — die persistierte Program-MAIN-Lineage

Seit 2026-09-02 trägt jedes Program einen vierten Record, `lineage` (`server.ts#ProgramLineage`),
und `GET /api/self/program-execution` rendert ihn wörtlich unter `authority.lineage` als
`{entries, dropped}` — `null`, wenn kein Record existiert. Er ist **weder Content noch Promotion
noch Founding**: Content darf eine Session VORSCHLAGEN, die Promotion ERTEILT der Owner, der
Founding-Marker lebt für eine Transition — die Lineage ist eine GESCHICHTE, an die nur
Autoritätsbewegungen anhängen und die nichts umschreibt. Aus `audit.jsonl` abgeleitet wird sie
absichtlich nicht: das Ledger ist Prosa, unbegrenzt, wird nie als State geladen. Vorher stand die
Herkunft einer MAIN-Bindung nur dort (`program_main_rebound … replaced slot:7`) und eine
Nachfolgerin konnte nicht rekonstruieren, wer wann die Autorität hielt.

**Eintrag:** `{slot, openedAt, sessionId, boundAt, via, endedAt, endedBy}`. `via` sagt, WIE der
Eintrag die Autorität bekam, `endedBy`, WIE das Halten endete; `endedAt`/`endedBy` sind gemeinsam
`null` (offen) oder gemeinsam gesetzt. Nur der neueste Eintrag darf offen sein.

| `via` | geschrieben von |
| --- | --- |
| `bootstrap` | der erste Bootstrap-Bind eines Programs (`bootstrapProgramMainReserved`) |
| `rebound` | ein Bootstrap über eine STALE Bindung — derselbe Moment wie die Trail-Zeile `program_main_rebound` |
| `succeed` | die Nachfolge (`succeedProgramMain`), der Eintrag der Nachfolgerin |
| `backfill-unknown` | genau EIN Eintrag beim Laden eines Programs, das `main` hatte, bevor der Record existierte — `boundAt` aus `main` kopiert, nie eine erfundene frühere Geschichte |
| `attach` | der Owner bindet ein aktives Program an eine MAIN, die schon für andere Programs ihres Projekts läuft (`bootstrap-main` mit `{slot}`, `server.ts#attachProgramToLiveMain`) — keine Session wurde dafür gegründet; Trail-Zeile `program_main_attach` |

| `endedBy` | Moment |
| --- | --- |
| `succeed` | am Bind der Nachfolgerin, im selben Save wie `main` |
| `retire` | der gebundene Occupant wurde abgebaut (`teardownSlotOccupant`, beobachtete Zeit); die Bindung selbst bleibt stehen — das IST „stale" |
| `rebound` | die Bindung wurde beim Rebind stale VORGEFUNDEN und ihr Ende nie beobachtet |
| `replaced` | ein Bootstrap über eine stale Bindung hat sie mit seinem Founding-Marker fallen gelassen und ist dann gescheitert — das Program steht aktiv und ungebunden, ohne Nachfolgerin |

**Der erste Close gewinnt.** Ein Rebind über eine Bindung, deren Abbau beobachtet wurde, lässt
`retire` samt Zeit stehen und trägt den Rebound nur als `via` des NEUEN Eintrags — sonst läse sich
ein toter Occupant, als hätte er bis zum Rebind gehalten. Jede Bewegung schreibt Close und Append
**im selben Save wie `program.main`** und rollt beide zurück, wenn der Save scheitert.
`backfillProgramMainSessionId` trägt eine nachträglich bekannte Session-Id auch in den Eintrag
derselben Belegung — ein Eintrag trägt nie eine Session-Id, die sein Slot nicht hatte.

**Deckel:** höchstens `PROGRAM_LINEAGE_MAX` (50) Einträge; der älteste fällt zuerst und wird in
`dropped` gezählt (Pin in `e2e/pins.ts` gegen diese Zahl und die Zustandsnamen oben).

**Loader, versioniert, default-deny** (`loadProgramLineage`, dieselbe Disziplin wie
`PromotionPolicy`): ein Record, der nicht exakt ein wohlgeformtes v1 ist (fremder Key, falsche
Version, unbekannter Zustandsname, mehr als 50 Einträge, ein offener Eintrag, der nicht der
neueste ist), lädt als ABSENT — nie feldweise repariert, nie mit einem Backfill überdeckt (das
sähe aus wie eine Legacy-Zeile und verstecke den Verlust) — und wird GEMELDET: eine `server.log`-
Zeile und die Trail-Zeile `program_lineage_unreadable` (Program-Id + Parse-Fehler, nie ein
Eintrag). Der Backfill gilt nur für Zeilen, die den Key nie hatten.

**Der `unknown[]`-Satz nennt die Lücke nur, wo eine ist:**

| Record | Satz |
| --- | --- |
| absent | `1 lineage gap: no persisted Program-MAIN lineage exists; earlier bound sessions of this program are not reconstructible.` |
| erster Eintrag `backfill-unknown` | `1 lineage gap: lineage begins at <boundAt>; earlier bound sessions are not reconstructible.` |
| `dropped > 0` | `<n> oldest lineage entries were dropped at the cap of 50; those bound sessions are not reconstructible.` |
| vollständig | keine Lineage-Zeile |

`sessionIdMatch` und der Rest von `authority` sind unverändert. `GET /api/programs` trägt den Record
im Program-Row mit (`publicProgram` spreizt das Program); der 4-Feld-`ProgramDigest` bleibt.

## subscription usage — Owner `GET /api/subscription-usage`, `POST /api/subscription-usage/refresh`

Beide Türen verlangen die bestehende Owner-Credential. Self-Credentials erhalten keine neuen
Rechte (401); Steward-Credentials sind außerhalb ihres Scope (403). GET akzeptiert keine
Queryparameter. POST akzeptiert ausschließlich `{"target":"local"}` oder
`{"target":"provider"}`; kaputtes JSON, weitere Felder, freie URL/Pfad/Shell und andere Ziele
sind 400. Während eines Reads ist POST 409. Ein unsupported Ziel antwortet 200 mit seinem
expliziten Zustand; es führt keinen Ersatzread aus.

Die Antwort `fleet.subscription-usage/v1` trägt `generatedAt` (Server-Uhr, Unixmillisekunden),
`codex`, `otherSubscriptions` und `model`. `codex.primary` und `codex.secondary` sind getrennt
`{used_percent,window_minutes,resets_at}` oder null/unknown. `resets_at` ist Unixsekunden;
Millisekunden in diesem Feld werden abgelehnt. Gemessene 0 bleibt 0. Beide Fenster stammen aus
demselben validierten Ereignis; Dauer und Reset werden nicht aus der Fensterposition geraten.

`codex.source` enthält `kind:"local-rollout"`, Ereigniszeit `measuredAt`, Readabschluss
`fetchedAt` (beide Unixmillisekunden), `ageMs`, `staleAfterMs:900000`, `reason`,
`limitId:"codex"|null`, `accountBound:false` und eine opaque SHA-256-`provenance` der validierten
Ereignisfelder. Sie belegt weder Account noch Session. Ein unbeschriftetes historisches
Codex-Ereignis hat `limitId:null`; ein ausdrücklich anderer Bucket wird ausgeschlossen.
Der feste lokale Sensor liest `$CODEX_HOME/sessions` bzw. `~/.codex/sessions` read-only.
Die lokale Beobachtung ist begrenzt: `source.selection` nennt `kind:"recent-file-tails"`,
`maxFiles:16`, `maxBytesPerFile:262144`, `historyComplete:false`. mtime wählt nur die 16 jüngsten
Dateien; pro Datei werden höchstens 256 KiB vom Ende gelesen. Unter diesen beobachteten
Ereignissen gewinnt die neueste validierte Ereigniszeit. mtime liefert weder Messzeit noch
Account-/Sessionidentität; außerhalb dieser Enden wird keine vollständige Historie behauptet.
Eine am Anfang abgeschnittene Zeile gehört nicht zur Beobachtung. Eine unvollständige letzte
Zeile darf fehlen; kaputte vollständige/innere Zeilen innerhalb der Beobachtung, invalide Fenster,
fehlende Messzeit oder Ereigniszeit nach der Server-Uhr machen die Quelle error/unknown mit null Fenstern.
Fehlende/unlesbare Quellen werden nicht zu 0. Ereignisse älter als 15 Minuten bleiben `stale`
mit ihren gemessenen Werten und Altersgrund, auch nach erneutem lokalen Lesen.

GET beobachtet beim ersten Read die lokale Quelle; weitere GETs projizieren den zuletzt gelesenen
Snapshot und berechnen sein Alter mit der Server-Uhr neu. POST local liest dieselbe gespeicherte
Quelle erneut, begrenzt auf fünf Sekunden, und prüft die Dateidentität vor/nach dem await.
Späte Resultate nach Timeout werden verworfen. Rohfehler, Rollouts, Pfade, Accountdaten, Tokens
und Prompt-/Antworttexte werden nie ausgegeben. `refresh` benennt `target`,
`status:not-requested|refreshing|ok|error|timeout|unsupported`, `startedAt`, `finishedAt`, `reason`.
Während des Reads kann GET den vorigen Snapshot mit `refreshing` sehen. `ok` bezeichnet einen
beendeten lokalen Read, keine neue Provider-Messung; stale bleibt sichtbar.

POST provider ist **unsupported**: Die installierten Schemata belegen
`account/rateLimits/read`, aber keinen gebundenen Account-Reader oder autorisierten Anschluss
(`docs/messungen/2026-09-30-codex-app-session-bridge.md`, Subscription-Vertrag). `codex.provider`
und `refresh.reason` nennen genau diese Grenze. Kein Account-/Providerrequest wird gestartet.
Ein reines Importieren des Sensors startet weder CLI-main noch Resetfeed, Netzwerk oder Seen-Cache.
Die bestehende CLI-Ausgabe, Exitcodes und `quotaPosition`-Berechnung bleiben bestehen.

Andere Subscriptions sind `unknown` mit Grund: kein gemessener Sensor und kein maschinenlesbarer
Quellen-/Geltungsvertrag für datierte Owner-Verfügbarkeitsmeldungen. Die GLM/z.ai-Meldung ist
keine Providerprobe. `model.ownerPreference` bleibt aus demselben Grund unknown;
`registerDefaults` projiziert ausschließlich `MODEL_DEFAULTS`. `selected` zeigt aktive
`slot`/`harness`/`model` aus `slot-state`, `decisionSource:"unknown"`, `usedTurnModel:null`.
Slot-Auswahl ist kein Beweis eines tatsächlich ausgeführten Turnmodells und kein Owner-Entscheid.
Quota löst keine Modellwahl aus; es gibt keine neue Policy-Persistenz.

Flächen: wire/server/docs/probes **apply**; reverse-state **not-applicable** (keine persistierten
Subscription-Felder); aktiver Provideranschluss **unsupported**; Client **not-applicable** in
diesem Schnitt, eine eigene Nachfolgekarte besitzt seine Darstellung.

## model — `POST /api/slots/:id/model` (OWNER-Route, nicht `/api/self/*`)

Schreibt Modell und/oder Effort eines LEBENDEN Slots **in den Datensatz** — ohne Respawn. Der Datensatz
ist, was der 2-s-Heal, `↻ restart` und die Nachfolge lesen; bis 2026-09-02 fielen alle drei still auf den
Spawn-Wert zurück, auch wenn die Pane längst per `/model` woanders lief (gemessen: Slots 1/5/6/9 auf
`claude-opus-5[1m]` im Datensatz, Fable 5.1 in der Pane).

```
curl -X POST http://<fleet-host>:<port>/api/slots/<id>/model \
  -H "authorization: Bearer $FLEET_TOKEN" -H "content-type: application/json" \
  -d '{"model":"claude-fable-5-1[1m]","effort":"high"}'
```

- Body `{model?, effort?, push?}`; mindestens `model` oder `effort`, sonst 400. Abwesendes Feld = unverändert; `null`/`""`
  löscht (Modell → Fleet-Default `DEFAULT_MODEL`, Effort → kein Flag).
- `push` ist optional und muss, wenn vorhanden, Boolean sein. Nur `push:true` versucht nach dem
  Datensatz-Update genau eine Zeile ``/model <model>`` in die lebende Pane zu senden. Der Pfad läuft
  durch das gemeinsame Delivery-Gate und verweigert eine belegte Composer-Zeile mit 409
  `model push held (…)`; ohne `push` wird die Pane nicht berührt.
- Validierung byte-gleich mit `open`/`dispatch`, beurteilt nach der Harness des Slots (`modelOf`/`effortOf`
  in `server.ts`): claude → `MODEL_RE`, deklarierte Fremd-Harness → `HARNESS_MODEL_RE`, Effort nur aus
  `effortLevels` des Adapters (codex etwa `low…ultra`, Adapter ohne Effort-Begriff lehnen jeden Wert ab).
  Ungültig = 400, Datensatz unverändert. Das `[1m]`-Suffix bleibt in der Spawn-Zeile single-quoted
  (`agentCmd`), die Route weitet nichts auf.
- **Register-Prüfung (seit 2026-10-02, Befund `6633fc41`):** nach dem Zeichensatz fragt
  `server.ts#modelOf` `model-register.ts`: Führt das Register den Namen unter einer ANDEREN Harness und
  nicht in `modelsForHarness(<Ziel-Harness>)`, ist es 400 `bad model (<name> is registered for harness
  <a>, not for harness <b> — harness <b> takes one of: …)`. Anlass: Slot 7 stand nach einer Nachfolge als
  `harness=codex, model=claude-opus-5-5[1m]`; `HARNESS_MODEL_RE` ließ den Namen durch, der Anbieter
  antwortete 400. Nur ein BEKANNTER Fehlgriff wird abgelehnt: ein Name, den das Register gar nicht kennt
  (lokaler `--oss`-Tag, Prüfmodell), bleibt beim Zeichensatz, und eine Harness ohne Register-Einträge
  (`pi`, `pi-ox`, `container`) wird nicht beurteilt. Dieselbe Prüfung gilt an jeder Tür, die `modelOf`
  fragt: `open`, `open-worktree`, `/api/lanes`, `model`, `dispatch`, Task-Spawn, `POST /api/self/succeed`
  und `lane-harness` (§lane-harness).
- Antwort `{ok, model, effort, modelPushedAt?}`; persistiert (`saveState`), Trail-Zeile `slot_model` mit dem
  resultierenden Paar. `GET /api/sessions` (Effort weggelassen, wenn null) und `GET /api/steward/sessions`
  (seit 2026-09-02 mit `effort`) zeigen den neuen Stand sofort. Ein erfolgreicher Push stempelt
  `modelPushedAt` nur prozesslokal auf der Slot-Zeile und schreibt `slot_model_push`; ein gehaltener
  oder ungewisser Push stempelt nichts.
- Owner-only: Steward-Token 403 (out of scope), Self-Token 401. Kein Board-Knopf, API-only wie `open`+`label`.
- `GET /api/sessions` trägt zusätzlich `paneModel`, wenn der Harness ein gemessenes Footer-Muster
  deklariert und die letzte höchstens alle 30 s laufende Pane-Lesung ein Modell erkannt hat. Heute
  deklariert nur der Claude-Adapter dieses Muster. Kein Treffer wird als weggelassenes Feld gelesen,
  nie als `null`; der Sensor ist prozesslokal und ändert den gespeicherten Datensatz nicht. Beweis der
  Spawn-Hälfte bleibt `./e2e-claude-gate.sh` (Rewrite, dann `↻ restart`, Spawn-Zeile trägt
  `--model '<neu>'` und `--effort '<neu>'`, gleicher `--resume`-Pin).

## lane-harness — `POST /api/slots/:id/lane-harness` (OWNER-Route, nicht `/api/self/*`)

Stellt eine LEBENDE Lane auf eine andere Harness/ein anderes Modell um und behält ihren Worktree
(Owner 2026-09-25, als zwei pi-zai-Lanes an 429/1308 hingen: Genauso müssen sich die Lanes
umstellen lassen, den Worktree behalten und die Arbeit mit einem anderen Modell wieder aufnehmen). Die Pane der Lane
endet, eine neue Session des Ziel-Harness startet im SELBEN Worktree auf demselben Branch.

```
curl -X POST http://<fleet-host>:<port>/api/slots/<id>/lane-harness \
  -H "authorization: Bearer $FLEET_TOKEN" -H "content-type: application/json" \
  -d '{"harness":"codex","model":"gpt-6.1-sol","effort":"high"}'
```

- Body `{harness, model?, effort?, container?, containerContext?}`; `harness` ist Pflicht (400
  `expected { harness, model?, effort? }`), Validierung in der Reihenfolge von `open`: unbekannte
  Harness → 400 `unknown harness`, eine Harness ohne Lanes (`pi-unfenced`) → 400, Modell gegen
  Zeichensatz UND Register des Ziel-Harness (§model) → 400 mit Harness-Namen, Effort aus dessen
  `effortLevels` → 400.
- 409 `not a lane` für einen Slot ohne Worktree; 409, solange auf der Lane ein Merge/Land läuft
  (`mergeInflight`) oder schon ein Neustart (Staffelstab, Dispatch) den Slot hält; 409, wenn die Session
  während der Vorbereitung wechselt. Inaktiver Slot → 400. Owner-only: Self-Token 401, Steward-Token 403.
- **Was bleibt:** Slot-Id, `worktree`, Branch, Task-Bindung (`taskId`/`originId`/`programId`/
  `releasedBy`), die gehaltenen Queue-Zeilen (`sent` auf diesem Slot), `laneSuccessions` und die Sitze
  (`laneSeats`), ein offenes oder geclaimtes Suite-Angebot. **Uncommittete Dateien bleiben
  byte-gleich** — anders als der Staffelstab verlangt der Wechsel KEINEN sauberen Baum, weil sein Anlass
  ein Ausführer ist, der mitten in der Arbeit stehen blieb. Browser-Profil und Remote Control fahren nur
  mit, wo der neue Harness sie trägt.
- **Was neu ist:** Session, `openedAt`, Self-Token (das alte antwortet 401), `harness`/`model`/`effort`.
- Der Fortsetzungsbrief (`server.ts#buildLaneHarnessBrief`, Kopfzeile `path=lane-harness`) nennt den
  Wechsel `alt → neu`, die Task-Id, `HEAD`, `git log <base>..HEAD`, `git status --porcelain` und den
  Auftrag im Wortlaut, darunter den Lane-Ausgang des NEUEN Harness.
- Antwort `{ok, slot, label, branch, successions, harness, model, effort, delivered: true}`; ein Brief, der
  nicht zugestellt wurde, ist 500 mit `delivered:false` — die Session steht dann, der Brief geht von Hand.
- Genau EINE Audit-Zeile `lane_harness`: `<branch> <alt> -> <neu> task=<id> uncommitted=<n> successions=<n>`
  (bzw. `… brief-undelivered: <grund>`).
- Kein zweiter Respawn-Pfad: der Neustart ist `server.ts#restartLaneSession`, dieselbe Funktion, die
  `server.ts#succeedLane` harness-treu ruft. Der Staffelstab zählt (`laneSuccessions + 1`, Deckel), der
  Wechsel nicht — er ist keine Übergabe der Lane an sich selbst, sondern ein Owner-Akt.

## dispatch — `POST /api/tasks/:id/dispatch` (OWNER-Route, nicht `/api/self/*`)

Sie steht hier, weil sie die eine Tür ist, durch die eine Zeile aus dem Queue-Rail in eine Lane
tritt und dabei ihr **Spawn-Triple** (`harness`/`model`/`effort`) trägt — dasselbe Triple, das
`POST /api/self/tasks` (§tasks) an der Filing-Tür SET-Zeit-validiert und als `Task.spawn`
persistiert. Owner-Route hinter `tokenGate`; der `▸ start lane`- und der `▸ clarify first`-Knopf
der Task-Workbench sind ihre beiden Aufrufer (`src/client.ts#qDispatchBody`).

**Per-Feld-Vorrang, serverseitig** (`server.ts`, Route `taskDispatch`): ein im Body genanntes Feld
gewinnt; ein fehlendes Feld (abwesend, `null` oder `""`) fällt auf die **eigene Wahl der Zeile**
(`taskSpawnOf(t)`: `Task.spawn`, fehlt es, die validierte Rolle ihrer gültigen Karte); fehlt beides,
läuft der Default-Adapter. Die Antwort nennt den effektiven Spawn samt Herkunft je Feld
(`spawn{harness, model, effort, from}`, `from` je Feld `body`/`row`/`card`/`default`), und
`ctl.sh dispatch` druckt ihn (`docs/queue-analyst.md` §3c). Die
kombinierte Wahl wird als GANZES gegen die effektive Harness geprüft — Harness zuerst, dann Modell
und Effort gegen genau diesen Adapter — und zwar VOR der Suche nach einem freien Slot: eine
ungültige Kombination bekommt ihre 400 und keine 409 über Kapazität, und es wird nichts gespawnt.
Die drei Ablehnungen, wörtlich (und wortgleich mit der Blockade, die der Client VOR dem Klick
zeigt — `e2e/tasks.ts` hält beide Texte gegen den Live-Server gleich):

- `unknown harness (one of: claude, pi, …)` (400)
- `harness <id> takes no model` · `bad model (must match …)` (400)
- `harness <id> takes no effort` · `bad effort (one of: low, medium, …)` (400)

**Was der Client sendet — zwei Akte, zwei Handler, zwei Bodies:**

```
# ▸ start lane: GENAU die vom Owner gewählten Felder des Triples, ungewählte sind ABWESEND
#   (so bleibt der Vorrang oben die Semantik: Zeile, dann Default). Auf einer rohen Zeile —
#   keine Analyse oder ein Verdikt, das den Owner wollte — reitet zusätzlich `acknowledged:true`
#   (der bestehende Raw-Start-Vertrag; die Audit-Zeile trägt dann `raw-acknowledged`).
POST /api/tasks/<id>/dispatch  {}                                          # alles Default
POST /api/tasks/<id>/dispatch  {"harness":"codex","model":"openai/gpt-5-codex","effort":"high"}
POST /api/tasks/<id>/dispatch  {"effort":"max","acknowledged":true}         # roh, bestätigt

# ▸ clarify first: dasselbe gewählte Triple unter `clarify:true`, NIE `acknowledged`
POST /api/tasks/<id>/dispatch  {"clarify":true}
POST /api/tasks/<id>/dispatch  {"clarify":true,"harness":"codex","effort":"high"}
```

Keiner der beiden Bodies trägt einen Status: die Zeile bewegt der Server. **Und er bewegt sie in
beiden Akten** — auch `clarify:true` öffnet eine Lane (die Clarify-Lane, `clarify-prompt.ts`),
setzt die Zeile auf `sent`, bindet sie an den Slot und parkt den Slot mit `awaiting:"owner"`;
die Note lautet `clarify lane <branch> — settling the done-criterion with you`. Ein Clarify-Start
ist also KEIN statusneutraler Akt, sondern eine Lane mit anderem Gründungsbrief und ohne
Exit-Footer (`e2e/tasks.ts` §(i) pinnt genau das). Was ihn vom Start trennt, ist der Brief und
das Warten, nicht die Zeile.

**Was die Zeile VOR dem Klick zeigt** (`src/client.ts#qSpawnRow`): die drei Picker aus dem
servergelieferten Katalog (`GET /api/harnesses`; Modell-Feld und Effort-Liste folgen der
EFFEKTIVEN Harness und fehlen, wo der Adapter das Konzept nicht hat), darunter die effektive
Wahl je Feld mit Herkunft — `picked` (im Body), `row` (persistierte Wahl der Zeile, aus
`GET /api/tasks`, nie aus dem Poll-Digest) oder `default` (abwesend; DEFAULT_SPAWN) — und, falls
die Kombination die 400 oben bekäme, die Ablehnung als Blockzeile: beide Knöpfe sind dann
deaktiviert. Ein leerer Katalog (Fetch nicht angekommen) blockiert nichts; der Server urteilt
weiter. Die Wahl lebt je Task-ID über den 2-s-Repaint hinweg und wird beim Schließen des
Fensters und beim Start verworfen. Eine Grenze, die der Client NICHT auflöst: die Route kennt
kein „Effort der Zeile löschen" — `""` ist dort abwesend, also fällt die Zeile auf ihren
gespeicherten Wert zurück; wer eine Zeile mit gespeichertem Effort auf eine Harness ohne Effort
setzt, sieht die Blockade und kann nur eine Harness mit Effort wählen oder die Zeile neu anlegen.

## profile — `POST /api/programs/:id/profile` (OWNER-Route, nicht `/api/self/*`)

Sie steht hier aus demselben Grund wie §promotion: sie schreibt einen Record, den eine Session an
anderer Stelle VERBRAUCHT — nur ist es diesmal keine Erlaubnis, sondern die **Ausführungsumgebung**,
in die eine Program-MAIN gegründet und in der sie danach beurteilt wird. Auch sie ist eine
**Owner-Route hinter `tokenGate`**: ein Self-Token bekommt 401, nicht 409. Eine Session, die ihn
schreiben könnte, würde sich ihre eigene Umgebung aussuchen. Genau EIN Schreiber im Server, und
kein Loader legt ihn je an.

```
curl -X POST http://<fleet-host>:<port>/api/programs/<program>/profile \
  -H "content-type: application/json" -H "authorization: Bearer $FLEET_TOKEN" \
  -d '{"profile":{"v":1,"kind":"game-maker"}}'   # erteilen
curl -X POST http://<fleet-host>:<port>/api/programs/<program>/profile \
  -H "content-type: application/json" -H "authorization: Bearer $FLEET_TOKEN" \
  -d '{"profile":null}'                          # löschen (idempotent)
```

**Der Record ist geschlossen und versioniert:** `{v:1, kind:"game-maker"}`. `confirmedAt` stempelt
der Server. Der Body liest ausschließlich `profile`; jeder weitere Top-Level-Key ist 400, jeder
unbekannte Key INNERHALB des Records ebenso, `v !== 1` ebenso, ein `kind` außerhalb der Liste
ebenso. **Abwesenheit ist die exakte Legacy-Form** — die Standard-MAIN, Byte für Byte.

**Der Loader degradiert zur ABWESENHEIT, nie feldweise** (wie bei §promotion) — und er nimmt dabei
nie die Program-Zeile mit: ein unlesbares Profil kostet den Record, nicht die bestätigte
Owner-Arbeit.

**Unveränderlichkeit, und warum sie hier strenger ist als bei der Promotion.** Eine Promotion wird
pro Land ausgegeben und an der Land-Route frisch geprüft; ein Profil wird EINMAL ausgegeben, bei der
Gründung — Gründungstext, Maschinenprüfung und Nachfolge-Gate hängen alle daran. Deshalb:

| Zustand | Schreiben |
| --- | --- |
| `complete` | echte Änderung 409 — Receipts, Outcomes und Briefs sind gegen die gelaufene Umgebung datiert |
| `active` **und** LIVE gebundene MAIN | echte Änderung 409 — die Session wurde unter diesem Vertrag gegründet |
| `active`, Bindung stale oder abwesend | erlaubt — genau hier soll die nächste Gründung eine frische Owner-Entscheidung benutzen |
| identische Erteilung / Löschung | **vor allen** Inflight-/LIVE-/Complete-Gates `ok:true` als echter No-Op; kein Audit, kein Save, `confirmedAt` wird NICHT neu gestempelt |

**Die Maschinengrenze von `game-maker`** wird aus git-Fakten abgeleitet, nie aus Dateinamen oder
Prompt-Text: `--absolute-git-dir` gegen `--git-common-dir` für die Checkout-Art, und der
**kanonische `--git-common-dir` für die Repository-IDENTITÄT** (alle worktrees eines Repositories
teilen einen Object-Store). Eine game-maker-MAIN darf nur in einem **dedizierten linked worktree
eines Ziel-Repositories** gegründet werden. Abgelehnt (400) werden daher drei Formen, jede mit
eigenem Satz:

| cwd | Warum |
| --- | --- |
| Fleet-Control-Checkout | eine Game-MAIN, die Fleet mutiert, ist nicht der Produktakt, den der Owner gewählt hat |
| PRIMÄR-Checkout des Ziel-Repos | der Baum, in dem alles andere steht, inklusive des Owners |
| **linked worktree von FLEET selbst** | hat einen eigenen toplevel, liest also `target-repo` UND `linked` — nur die Repository-Identität lehnt ihn ab |

Eine **unlesbare** Identität lehnt ebenfalls ab: ein Gate, das seine eigene fehlende Messung als
die erlaubende Antwort liest, ist keins.

**Dediziert heißt dediziert (409).** Der Schutz gilt nicht nur in einem Preflight-Snapshot:
`gameMakerTreeLeases` reserviert den angefragten Baum synchron und kanonisiert ihn nach dem git-
Preflight; jede `openSlot`-Variante meldet davor ein `OpenSlotIntent` und prüft dieselbe Grenze. Nach
Preflight und Slot-Auswahl trägt das Program zusätzlich den server-erzeugten, geschlossenen
Sicherheitsmarker `founding` v2. Er nennt Profil, Versuch, Modus, Target-Root, Startzeit sowie Target
und gegebenenfalls Vorgänger jeweils mit `{slot, openedAt, selfTokenHash}`. Der Hash ist der
kleingeschriebene SHA-256 des rohen Slot-Tokens; das Token selbst steht nie im Marker. Marker und
Bootstrap-Fallback werden durabel geschrieben, **bevor** `openSlot` beginnt; die exakt passende
Slot-Zeile wird danach durabel, bevor der Pane-Spawn beginnt. Kein Request-Body darf Attempt,
`openedAt`, Token oder Hash wählen. Der gemeinsame Tree-Gate schützt Game-Maker-Live-Bindungen,
synchrone Leases und persistierte Game-Maker-Foundings. Nur der interne Versuch mit exakt demselben
Marker und dem prozesslokalen rohen Target-Token darf seinen reservierten Slot öffnen.

Damit schließen beide Reihenfolgen — Game-Maker zuerst oder generischer Open zuerst — bevor zwei
Sessions denselben Baum betreten, auch über einen Server-Neustart hinweg. Eine laufende Game-Maker-
MAIN hält ihren konkreten linked worktree bis Kill oder Program-Abschluss exklusiv. Ein sibling
linked worktree desselben Repositories bleibt erlaubt; Standard gegen Standard bleibt unverändert.
Die Nachfolge besitzt als einzigen durablen Permit exakt `{slot, openedAt, selfTokenHash}` ihrer
gebundenen Vorgängerin und lehnt jede weitere Besetzung ab. Seit dem In-Place-Respawn
(`server.ts#respawnInPlace`) ist ihr Target DERSELBE Slot: der Marker nennt Vorgänger und Target mit
gleicher Slot-Nummer und verschiedenem `openedAt` (der Loader verweigert v2 nur noch bei gleicher
Belegung, v1 weiter bei gleichem Slot). Als laufende Autorität reicht der persistierte Permit nicht:
bis zum Kill muss zusätzlich die vor dem ersten Await erfasste Live-Identität
`{slot, openedAt, cwd, selfToken}` unverändert im Vorgänger-Slot stehen.

Preflight-Ablehnungen gelten für Bootstrap UND Nachfolge und kommen, BEVOR ein Slot geöffnet, eine
Bindung bewegt oder ein Context-Receipt geschrieben wurde. Sobald der Sicherheitsmarker existiert,
ist er selbst die Crash-Barriere. Neue Standard- und Game-Maker-Versuche schreiben beide v2;
Standard erhält dadurch keine Baum-Exklusivität, sondern nur Schutz für seinen exakten Target-Slot.
Den Live-Identitätscheck bis zum Bindungsschnitt teilen Standard- und Game-Maker-Succession, weil
Owner-Kill dieselbe Autorität in beiden beendet: vor dem Kill prüft er die Vorgängerin, nach dem
In-Place-Open den exakten Kandidaten und die unveränderte Bindung des Programs.

**Restart und der eine Erfolgsschnitt.** Der Loader akzeptiert den geschlossenen v2-Satz für
Standard und Game-Maker sowie v1 ausschließlich als Game-Maker-Legacy. Null, unbekannte Versionen
oder Felder, falsche Hash-/Profilformen, unmögliche Modus-Bindungen und doppelt belegte Target-Slots
verweigern den Serverstart; die State-Datei bleibt dabei unverändert. Nach State-/Slot-Load und
tmux-Adoption, aber vor Self-Heal und `Bun.serve`, wird ein valider offener Versuch deterministisch
zurückgerollt: ohne Kandidat wird nur der stale Marker gelöscht; der exakt passende Kandidat wird
zuerst beendet, seine tmux-Abwesenheit bewiesen und erst dann werden Slot und Marker gelöscht. Ein
recycelter Target-Slot in einem anderen Root bleibt unangetastet und nur der Marker fällt. Beim
Standard-Founding verweigert ein recycelter Target-Slot im selben Root mit anderem Token-Hash den
Start; andere Slots im selben Root sind kein Konflikt. Beim Game-Maker verweigert jede
widersprüchliche Belegung im geschützten Baum den Start und lässt Marker und Pane stehen. Eine
Succession behält dabei ihre alte `Program.main`-Bindung. Es gibt weder
Brief-Replay noch Auto-Bind; ein bereits geschriebenes Receipt darf verwaisen und ist nie
Bindungsquelle. Für eine In-Place-Succession heißt das dreierlei: steht im Target-Slot noch die exakte
Vorgängerin (Crash vor dem Kill), fällt nur der Marker und sie bleibt gebunden; ist der Slot leer (Crash
zwischen Kill und Open), fällt der Marker; steht der exakte Kandidat dort, wird er beendet und der Marker
fällt. In den beiden letzten Fällen ist die Vorgängerin schon beendet — die Bindung bleibt stale, ihr
Lineage-Eintrag wird als `retire` geschlossen, und `bootstrap-main` gründet das Program neu.

Bootstrap: nach Target-Open, nach Brief-Send vor dem Receipt und nach dem Receipt unmittelbar vor dem
Bindungsschnitt wird die vollständige Live-Identität erneut geprüft. Unmittelbar VOR dem Brief-Send
bindet der Bootstrap den Kandidaten nur im Speicher (`program.main`), damit der erste Abruf der
Owner-Korrekturen, zu dem der Brief `vor deinem ersten Akt` auffordert (bei einer Claude-MAIN steht die Sicht
seit Charge 4 schon gefaltet im Brief, die Leseansicht als Live-Quelle), schon die Program-MAIN-Position
liest (50055013). Diese Bindung erreicht nie die Platte, solange der Bootstrap-Marker steht
(`server.ts#stateSnapshot`), bekommt keinen Lineage-Eintrag und wird von jedem Fehlerweg zurückgenommen
(Cleanup des Bootstraps, `server.ts#clearProgramFounding`): eine gescheiterte Erstzustellung hinterlässt
weder Bindung noch Receipt. Erfolg schreibt zuerst das Receipt und macht danach in genau einem durablen
Program-State-Cut die Bindung dauerhaft, schreibt ihre Lineage und entfernt `founding`.
Succession (in place): jede Ablehnung VOR dem Kill — Autorität geändert, Handover nicht rückladbar —
entfernt nur den Marker, die Vorgängerin bleibt gebunden stehen. Nach dem Open prüft ein einziger
Schnitt, ob der exakte Kandidat noch steht und das Program noch die Vorgängerin nennt; dann verschiebt
genau ein durabler Program-State-Cut Bindung, Handover, Lineage und offene Attention und entfernt
`founding` — VOR Brief und Receipt, denn die Vorgängerin ist bereits beendet. Ein Owner-Recycle in diesem
Fenster wird nie gebunden (409, der Fremde bleibt unangetastet); eine abgewiesene Zustellung kostet den
Brief, nicht die Linie. Das Receipt folgt dem Send als Evidenz. Owner-Kill eines exakten Founding-Targets
benutzt denselben kill→Abwesenheitsbeweis→Slot-/Marker-Cleanup-Pfad; steht dort noch die Vorgängerin,
fällt nur der Marker und der Kill trifft danach sie.

Kann `tmux new-session` den Pane-Start nicht innerhalb seiner eigenen Frist belegen, antwortet das
Founding mit 503, `availability:"unknown"` und nur `{attemptId, slot, openedAt}` unter `affected`.
Ist die exakte Abwesenheit beweisbar, lautet `recovery:"rolled-back"`; andernfalls bleibt Marker samt
Kandidat erhalten und `recovery:"pending"`. Ein Retry eines pending Markers öffnet keinen weiteren
Slot und nennt dieselbe `affected`-Identität. Rohe Tokens und ihre Hashes verlassen die State-Grenze
nicht über diese oder die Program-API.

Die tmux-Grenze ist dabei dreiwertig: `present`, `absent`, `unknown`. Nur eine erfolgreiche
Session-Aufzählung beweist Zugehörigkeit oder Abwesenheit; ein fehlgeschlagener Probe- oder
Pfad-Read ist `unknown`, nie HOME und nie Abwesenheit. Beim Game-Maker wird vor dem Löschen eines
stale oder fremd recycelten Markers zusätzlich jeder live beobachtete Slot-Root **und jeder geladene
`Slot.cwd`-Root** gegen den geschützten Target-Root geprüft: eine persistierte Zeile ohne Pane ist
ein bevorstehender Self-Heal, nicht Abwesenheit. Nur die exakt gebundene Succession-Vorgängerin samt
Token-Hash ist ausgenommen. Eine andere Session oder dormant Slot-Zeile im selben Baum lässt den
Start mit Marker und Zeile/Persistenz unangetastet verweigern; ein sibling linked worktree bleibt ein
anderer Baum. Standard scannt diese anderen Slots bewusst nicht.

**Lifecycle-Schreiber sind während der Gründung gesperrt.** Solange ein Program-MAIN-Founding dieses
Programs läuft — synchron in `programBootstrapInflight` oder durabel in `Program.founding` —
antworten eine **echte Profiländerung**, ein zweites Founding und `complete` mit 409. Die Gründung
liest das Profil ZWEIMAL — an der Maschinenprüfung und beim Bauen des Briefs — und dazwischen liegen
Slot-Öffnung, Boot-Grace und Readiness-Wait. Ohne diese Sperre könnte ein Standard-Bootstrap, dessen
Maschinenprüfung niemand gefahren hat, einen game-maker-Brief ausgeliefert bekommen; `complete`
könnte eine später gebundene MAIN an ein terminales Program hängen. Ein identischer Profil-Retry
antwortet vor allen Sperren 200 und schreibt nichts.

`complete` ist der Owner-Akt, der die Game-Maker-Exklusivität freigibt. Er ist nur wahr, nachdem
der Owner die Produktarbeit bewusst beendet oder stillgelegt hat; ein laufendes `founding` bleibt
409. Completion beendet eine vorhandene MAIN-Pane nicht automatisch — Pane-Retirement und
Program-Lifecycle bleiben getrennte Owner-Entscheidungen.

### Program abschließen — `POST /api/programs/:id/complete`

Ohne Body oder mit `{}` schließt die Owner-Tür ein aktives Program nur, wenn keine offenen
Pflichten mehr vorliegen. Sonst antwortet sie 409 mit `obligations`: `lanes` (laufende Slot-IDs
mit dieser `programId`), `clarifications` (offen oder `send-uncertain`), `attention` (offen oder
`send-uncertain`), `reports` (unbeurteilte Program-Reports) und `watches` (armiert von der exakt
gebundenen MAIN-Belegung). Jede Liste enthält die IDs der betreffenden Zeilen; ungelesene
Program-Inbox-Einträge zählen nicht als Sperre. Das Program bleibt `active`.

`{"force":true}` schließt trotz dieser Pflichten. Die 200-Antwort trägt dieselbe
`obligations`-Liste; eine Audit-Zeile `program_complete_forced` hält Program-ID und Liste fest.
Weitere Body-Felder oder ein anderer `force`-Wert sind 400. Ein bereits abgeschlossenes Program
antwortet weiterhin idempotent 200. Nach einem erzwungenen Abschluss kann eine noch laufende
Lane ihren Report an die Owner-Inbox filen; ihre `provenance.programId` bleibt erhalten. Der
Rückfrage-Weg wird dadurch nicht geändert.

**Die Nachfolge hat ein zweites Gate.** Das generische bleibt unverändert (HANDOFF.md existiert, ist
sauber, jünger als die Session). Für `game-maker` wird zusätzlich die COMMITTETE HEAD-Fassung
gelesen: ihr erster Abschnitt muss höchstens 4096 Bytes groß sein, exakt `## Current game
checkpoint` überschrieben sein und genau die sieben einzeiligen Felder `Build` (40 Zeichen
kleingeschriebenes Hex) · `Launch` · `Last replay` · `Experience` · `Open defect` · `Next` ·
`Critic` tragen — keine Zeile mehr. Fehlend, doppelt, mehrzeilig, leer oder zu groß ⇒ 409, ohne
Slot, ohne Rebind, ohne Receipt. **`Build` muss zusätzlich ein Commit sein, das dieses Repository
HAT** (`git cat-file -t`): vierzig Hex-Zeichen sind eine Form, kein Build, und eine sha, die nichts
benennt, macht den Vergleich der Nachfolgerin zu einer unbeantwortbaren Prüfung im Gewand einer
Prüfung. Dass Fleet damit den GESPIELTEN Commit beweist, folgt daraus NICHT — das bleibt die eigene
Beobachtung der Session und bleibt bei Abweichung `unknown`.

Checkpoint-Feldreihenfolge: `Build`, `Launch`, `Last replay`, `Experience`, `Open defect`, `Next`, `Critic`.
`Last replay` benennt, soweit anwendbar, den exakten Seed, den realen Input und die
Capture-Evidenz; es ist kein achtes Feld.

**`carry` ist für eine game-maker-Nachfolge 409.** Es gibt genau EINEN Übergabekanal, und das ist
der committete Checkpoint: lesbar für Nachfolgerin und Owner-Proof, und er überlebt die Pane.
`carry` ist ein unpersistierter Satz im Prompt; beide zusammen wären zwei Kanäle, die einander
widersprechen können. Abgelehnt statt ignoriert — ein still verworfener carry ist eine Übergabe, die
ihre Autorin für zugestellt hält. Für Standard-Programs bleibt `carry` unverändert.

Ein frischer sensorischer Kritiker liest diesen Checkpoint **nie**: weder Pfad noch Inhalt dürfen in
seinem Pack stehen. Er wird erst nach einem Playable operator-orchestriert und erhält nur den
versiegelten Build, Launch, Real-Input und die Captures — keine Game Card, kein `HANDOFF.md`, keine
Hypothesen oder Rationale. `Experience`, `Open defect`, `Next` und frühere `Critic`-Urteile bleiben
damit predecessor→successor-/Owner-Evidenz statt Vorprägung des frischen Blicks.

**Projektion:** `GET /api/programs` trägt Profil und einen laufenden `founding`-Marker im Program-Row,
entfernt aus v2 aber beide `selfTokenHash`-Felder. `GET /api/self/program-execution` trägt das Profil
als `program.profile` (`null` = Standard-MAIN), damit die gebundene MAIN einen typisierten Sensor hat
statt ihre eigene Prosa zu lesen. Der heiße `ProgramDigest` der 2-s-Sessions-Poll bleibt unverändert
bei vier Feldern.

**Trail:** jede Erteilung und jede echte Löschung schreibt `program_profile`.


## promotion — `POST /api/programs/:id/promotion` (OWNER-Route, nicht `/api/self/*`)

Sie steht hier, weil sie die eine Erlaubnis erteilt, die eine Session an anderer Stelle VERBRAUCHT
(§land) — aber sie ist eine **Owner-Route hinter `tokenGate`**: ein Self-Token bekommt hier 401,
nicht 409. Das ist Absicht und die ganze Pointe des Records: eine Session, die ihn schreiben
könnte, würde sich ihre eigene Land-Autorität erteilen. Genau EIN Schreiber im Server
(`e2e/pins.ts` pinnt es), und kein Loader legt ihn je an.

```
curl -X POST http://<fleet-host>:<port>/api/programs/<program>/promotion \
  -H "content-type: application/json" -H "authorization: Bearer $FLEET_TOKEN" \
  -d '{"policy":{"v":1,"selfLand":"guarded"}}'      # erteilen
curl -X POST http://<fleet-host>:<port>/api/programs/<program>/promotion \
  -H "content-type: application/json" -H "authorization: Bearer $FLEET_TOKEN" \
  -d '{"policy":null}'                              # widerrufen (idempotent)
```

**Die Antwort nennt den geänderten Fakt, nicht den Record** (seit 2026-09-18):
`{ok, id, promotion}`, `promotion: null` nach einem Widerruf. Dasselbe Muster gilt für alle
Owner-Feldtüren am Program — `profile`, `dispatch`, `release` antworten `{ok, id, <feld>}`
— und für die Übergänge `confirm` · `activate` · `complete`: `{ok, existing?, id, status}`, bei
`confirm` zusätzlich `promotion`, weil der Confirm sie vergeben kann. Den ganzen Record liest
`GET /api/programs`. Anlass: eine Vergabe EINES Enum-Werts antwortete mit ~4 373 Tokens, die Hälfte
davon Inbox (aktive Records: Median 22 798 B, max 41 587 B, b1563efb).

**Der Record ist geschlossen und versioniert:** `{v:1, selfLand:"off"|"green-only"|"guarded"}`.
`confirmedAt` stempelt der Server — ein Wert von der Leitung würde den Owner-Akt datieren lassen.
Der Body liest ausschließlich `policy`; jeder weitere Top-Level-Key ist 400, jeder unbekannte Key
INNERHALB der Policy ebenso, `v !== 1` ebenso, ein `selfLand` außerhalb der Liste ebenso. Nichts
wird still verworfen: ein ignoriertes Feld ist ein Feld, das der Owner für berücksichtigt hält.

**Die drei Sprossen, und die Abwesenheit als vierte:**

| Wert | Was eine gebundene Program-MAIN darf |
| --- | --- |
| *(kein Record)* | nichts — Owner-only, die Legacy-Form jedes Programs |
| `"off"` | nichts, aber der Owner hat es AUSGESPROCHEN (unterscheidbar von: nie gesagt) |
| `"green-only"` | ein sauberes, grünes Land der eigenen Zeile über §land |
| `"guarded"` | zusätzlich: einen agent-AUFGELÖSTEN Konflikt bestätigen, mit frischem Verify |

**Der Loader degradiert zur ABWESENHEIT, nie feldweise.** Alles, was kein exakter v1-Satz ist —
unbekannter Key, falsche Version, unbekannter Wert, fehlender oder absurder Stempel —, lädt als
„der Owner hat nichts erteilt". Eine halbe Erlaubnis ist keine schwächere, sondern eine andere.

**Trail:** jede Erteilung und jeder echte Widerruf schreibt `program_promotion`. Ein Widerruf auf
einen ohnehin abwesenden Record ist `ok:true` ohne Zeile — es gibt nichts zu datieren.

### Zwei Tueren, ein Verhaeltnis: der Vorschlag BITTET, der Confirm VERGIBT (seit 2026-09-17)

Die Tuer oben erteilt NACHTRAEGLICH — und genau dort ging die Erlaubnis in der Praxis verloren:
gemessen am 2026-09-17 trugen 40 von 71 Programs eine `promotion`, aber nur ZWEI der VIER aktiven.
Der Mechanismus fehlte nie, es fehlte EIN DATENSATZ, und es faellt erst auf, wenn eine fertige,
verifizierte Lane wartet. Seitdem kann ein VORSCHLAG die gewuenschte Sprosse mittragen, und der
Owner vergibt sie in dem Akt, in dem er ohnehin entscheidet.

```
# ein Vorschlag mit Wunsch (Owner-Tuer ODER POST /api/self/programs — eine Session darf BITTEN)
curl -X POST http://<fleet-host>:<port>/api/programs \
  -H "content-type: application/json" -H "authorization: Bearer $FLEET_TOKEN" \
  -d '{"title":"…","intent":"…","successCriterion":"…","nonGoals":[],"decisions":[],
       "evidence":[],"openQuestions":[],"promotionRequest":{"v":1,"selfLand":"green-only"}}'

# der Owner-Akt: bestaetigen — und in DEMSELBEN Akt die Sprosse vergeben
curl -X POST http://<fleet-host>:<port>/api/programs/<program>/confirm \
  -H "content-type: application/json" -H "authorization: Bearer $FLEET_TOKEN" -d '{}'

# …oder die Sprosse dabei korrigieren bzw. den Wunsch abraeumen
  -d '{"promotionRequest":{"v":1,"selfLand":"off"}}'   # datiertes NEIN, nichts Landbares
  -d '{"promotionRequest":null}'                        # Wunsch entfernt, gar kein Record
```

**`promotionRequest` ist ein WUNSCH, nie eine Berechtigung.** Er ist `{v:1, selfLand}` — **ohne
`confirmedAt`**, denn ein Wunsch ist kein Akt, und ein Stempel darauf waere eine Erlaubnis in der
Form einer Bitte. Er ist der einzige Record auf einem Program, den eine SESSION schreiben darf, und
das ist aus genau einem Grund ungefaehrlich: **die Land-Route liest `promotion` und nur
`promotion`** (`e2e/pins.ts` pinnt, dass `promotionRequest` in `selfLandTaskForMain` nirgends
vorkommt). Ein Program mit Wunsch und ohne Policy ist Byte fuer Byte ein unpromotetes Program.

**Der Confirm verbraucht ihn — in beide Richtungen.** `proposed -> confirmed` schreibt aus einem
vorhandenen Wunsch `promotion = {v:1, selfLand, confirmedAt}` (Stempel **serverseitig**, wie an der
Tuer oben) und loescht den Wunsch. Er ueberlebt seinen eigenen Uebergang nie, also koennen `active`
und ein Wunsch nicht koexistieren — deshalb braucht keine Route weiter unten eine Regel, den Wunsch
zu ignorieren. Ein Confirm **ohne** Wunsch vergibt weiterhin NICHTS.

**Der Wunsch ist ProgramContent** (`PROGRAM_CONTENT_KEYS`), damit der EINE Korrekturpfad, den der
Owner schon hat, ihn mittraegt: der Confirm-Body legt sich ueber den gespeicherten Vorschlag. Der
Uebergang raeumt den Wunsch dabei ZUERST ab und laesst den gemergten Inhalt entscheiden — sonst
wuerde ein `"promotionRequest": null`, das ihn zuruecknehmen soll, den alten Wunsch still stehen
lassen und die Sprosse doch vergeben.

**Der Loader degradiert zur ABWESENHEIT — auf der Leitung wie auf der Platte, mit demselben
Reader** (`loadPromotionRequest`, in `loadPromotion`s Disziplin). Ein unbekannter Key, eine falsche
Version, eine unbekannte Sprosse, ein von der Leitung diktiertes `confirmedAt`: laedt als „kein
Wunsch". Ein kaputter Wunsch ist aber **kein 400** — er ist optional und vergibt nichts, also darf
er einen sonst tadellosen Vorschlag nicht scheitern lassen: angenommen-aber-abwesend.

**Ein wiederholter Confirm ist ein Retry, keine zweite Vergabe.** Die Idempotenz vergleicht die
sieben Inhaltsfelder OHNE den Wunsch (der erste Confirm hat ihn verbraucht); ein erneuter Klick mit
demselben Body ist `existing:true` und stempelt nicht neu. Nachtraeglich Gewaehren und Widerrufen
bleibt die Tuer oben.

**Trail:** die Vergabe im Confirm schreibt dieselbe Zeile wie die Tuer, mit Herkunft:
`program_promotion  <id> selfLand=<rung> via confirm`.

**Die Oberflaeche zeigt den Wunsch DORT, wo bestaetigt wird** (`src/client.ts#promotionRequestState`,
Abschnitt „Promote" der Program-Detailflaeche, nur auf einer `proposed`-Zeile). Der Confirm-Button
des Boards sendet einen LEEREN Body und traegt den Wunsch also unsichtbar mit — eine Berechtigung,
die im Augenblick der Vergabe unsichtbar ist, wird versehentlich vergeben. Fuenf Zustaende wie bei
`promotionState`, und `unreadable` ist einer davon: ein Wunsch, den der Build nicht lesen kann,
wird beim Confirm FALLEN GELASSEN, also waere „Sprosse" ein Versprechen und „nichts" eine Luege.

## Pane-Zustellungen und Buendelfenster

Jede Pane-Zustellung traegt am Transportpfad die Klasse `sofort` oder `buendelbar`. Owner-Nachrichten,
Gruendung/Nachfolge, Kontext-/Nachfolge-Erinnerungen (`migrate-nudge`), Rueckfragen, Land-Bitten,
Entscheidungen/Attention sowie rote Verify- und Audit-Ereignisse sind sofort. Quittungen, Infos und gruene Ereignisse koennen pro Empfaenger in
einem Turn mit ihren vollstaendigen Originaltexten und Kopfzeilen zugestellt werden. Eine sofortige
Zustellung loest ein wartendes Buendel im selben Turn aus; sie wartet nie auf dessen Zeitfenster.
Ihr Original steht im Buendel zuerst. Ueber 32 KiB speichert der bestehende Pane-Inbox-Pfad das
gesamte Buendel bytevoll mit Koepfen in einer Datei und tippt eine Referenz in genau einem Turn;
die Referenz nennt Event-IDs und Klassen, damit Dringlichkeit ohne Dateilesung sichtbar bleibt.

`FLEET_DELIVERY_BUNDLE_SEC` ist standardmaessig `900`; `0` deaktiviert das Zeitfenster fuer
isolierte Suites. Der Server liest die letzte Assistant-Usage derselben Session: Claude mit
`ephemeral_1h_input_tokens > 0` hat 3600 s TTL, mit `ephemeral_5m_input_tokens > 0` 300 s;
bei beiden 0 gilt die zuletzt gesehene Stufe derselben Session, ohne lesbare Stufe 300 s.
Codex nimmt 1800 s, andere Harnesses 300 s. Die Kante ist letzter Request plus TTL minus
`min(300 s, TTL/5)`; das Buendelfenster endet spaetestens an dieser Kante. Ist sie vorbei,
wartet nur ein `fleet-event` ohne eigenes Watch-Abo bis zur naechsten sofortigen Zustellung.
`auto`, `inbox-nudge`, `report-decision` und alle anderen buendelbaren Pfade werden auch kalt
nach ihrem Buendelfenster zugestellt; ein selbst abonniertes Watch-Ereignis ebenso. Solange ein
Buendel wartet,
berechnet der Watch-Tick die Kante aus der neuesten Session-Usage erneut; ein Wechsel der
Claude-Cache-Stufe bleibt nicht am alten Timer haengen.

Ein unversuchtes Buendel loest eine Program-MAIN- oder Orchestratorin-Rolle erst beim Ausliefern
auf. Eine Slot-Adresse bleibt an den `openedAt`-Insassen beim Einreihen gebunden: endet er,
verwirft der Flush den Eintrag mit `delivery_bundle_dropped`, auch wenn der Slot inzwischen neu
belegt ist oder eine sofortige Zustellung das Buendel ausloest. Ein leerer Slot wird beim naechsten
Watch-Tick verworfen. Die Insassen-Pruefung erfolgt nach den Zustell-Gates und vor dem Paste;
ein Report-Entscheid endet dabei als `worker-gone`, ein gruenes Slot-Watch-Event als
`receiver-gone`. Rollen-Adressen behalten ihre Umleitung und ihr 30-s-Fenster bei Abwesenheit.
Eine abgewiesene Zustellung an den lebenden Insassen bleibt im Buendel. Ein bereits als
`send-uncertain` persistierter Versuch bleibt an seinen `openedAt`-Insassen gebunden.
`send` im Audit nennt
`deliveryClass`, `ttlSec`, `ttlQuelle` (`1h`, `5m`, `codex`, `unknown` — oder für einen
Pi-Anbieter die Quelle seiner Dauer, z. B. `Treffer bis 8,75 h beobachtet (2026-10-29,
391 Aufrufe, deepseek-flash), 6 h vorsichtig gewählt`) und `cache` (`warm` oder `kalt`); `delivery_bundle_*` trennt Queue, Send, Abweisung,
Umleitung und Drop.

Ein sofortiger Owner-Send nimmt mit, was für seinen Empfänger wartet, unter welcher Adresse es
auch eingereiht ist: Rollen-Adresse (`orchestrator`, `program:<id>`) und eigener Slot (`slot:N`,
etwa ein Self-Auto). Gesucht wird nach Empfänger, wie für `heldDeliveries`; alles geht in einem
Paste hinaus, die Owner-Nachricht zuerst. Dass die Session gerade arbeitet, hält dabei nichts
zurück: neben einem Owner-Send gilt das Busy-Gate der Einträge nicht. Kill-Switch, Quiet Hours,
Harness-Policy, der frische Agenten-Nachweis und ein Blockschirm gelten weiter. Verweigert eines
davon die gemeinsame Zustellung, bleiben die Maschinenentries mit ihren Promises und
Empfängerbindungen in ihrem eigenen Bündel und im bestehenden Retrypfad; nur der Ownerpayload geht
separat durch `sendText`. Draft-, Agent-, Occupant- und Readinessprüfungen gelten dabei weiterhin.
Ein Owner-`/`-Befehl geht weiterhin allein.
Der Flush prueft die Gates fuer den aktuellen Empfaenger erneut, mit der strengsten Policy aller
enthaltenen Eintraege, und verlangt bei etablierter Pane einen frischen Agenten-Nachweis vor dem
Paste. Busy (nur ohne Owner-Send), Kill-Switch und Quiet Hours halten das Buendel fuer einen
spaeteren Versuch.
No-Agent, No-Pane und Blockschirm verwerfen es vor dem Paste; `delivery_bundle_dropped` nennt
das Gate und die Aufrufer erhalten den bestehenden Reject.

## send whenFree — `POST /send` (OWNER-Route, nicht `/api/self/*`)

Die beiden Chat-Eingaben verwenden denselben `deliver`-Pfad und behalten bei Ablehnung ihren
lokalen Text. `receipt.delivery:"refused"` belegt null getippte Bytes, keinen Draftgrund:
die Anzeige unterscheidet belegtes `error:"composer occupied (…) — nothing typed"`, No-Agent,
`gate=…` und einen Occupantwechsel. Unbekannte Gründe und fehlende/kaputte Receipts behaupten
weder Draft noch Erfolg; die Meldung gibt keine Rohfehlermeldung oder Credentials aus.
`delivery:"uncertain"` mit `acceptance:"not-observed"` heißt ausdrücklich nicht beobachtete
Annahme; plain `uncertain` bezeichnet den ungewissen Transportausgang. Beide bleiben getrennt,
ohne erneuten Paste oder automatische Wiederholung. Ein Occupantwechsel vor dem Paste ist
eine Verweigerung, ein Wechsel nach dem Paste bleibt uncertain.

Anlass (2026-09-19, Orchestratorin Slot 4): ein `/send` an Slot 3 kam mit
`409 composer occupied (2 chars) — nothing typed` zurück, weil „Ok" ungesendet im Eingabefeld stand;
der Absender fuhr einen eigenen Retry-Loop (alle 15 s), bis der Owner das Feld leerte. Der Parkplatz
ersetzt diesen Loop (`server.ts`, Kommentar `THE PARKED SEND`).

- **Opt-in:** `{"slot":3,"text":"…","whenFree":true}` (optional `"whenFreeTtlSec": 1..1800`, Default
  1800). Ist das Feld belegt, antwortet die Route **202** mit
  `receipt:{sendId, at, delivery:"parked", receiver, parked:{draftChars, holds, nextProbeAt, deadlineAt}}`.
  Ist es frei, geht der Send sofort raus wie immer (200). **Ohne `whenFree`** bleibt das Verhalten
  byte-gleich: 409 mit demselben Satz und `delivery:"refused"`.
- **Zustellung:** ein eigener Tick auf der Autos-Kadenz probt dieselbe Vor-Paste-Lesung wie jeder
  Send, im Abstand der Hold-Backoff-Funktion der Events (`holdBackoffMs`: 2 Ticks, verdoppelnd bis
  12). Pro Slot wird nur die älteste geparkte Nachricht angetippt — eine spätere überholt keine
  frühere. Geliefert wird genau einmal; ein unsicherer Ausgang (Paste teilweise/nicht angenommen)
  wird `delivery:"uncertain"` und NIE wiederholt.
- **Der Entwurf wird nie angefasst:** kein Leeren, kein Stash, keine Löschtaste. Getippt wird erst,
  wenn die Pane selbst ein leeres Feld zeigt.
- **Occupant-Pin:** geparkt wird für den Occupant zum Park-Zeitpunkt (Slot + `openedAt` +
  Self-Token). Wird der Slot neu belegt, fällt die Nachricht als `delivery:"dropped"` mit Grund
  („the receiver occupant ended or was replaced …") — die neue Pane bekommt sie NIE.
- **Deckel:** höchstens **3** geparkte Sends je Slot (der vierte: 409 `delivery:"refused"`, Satz
  endet auf „not parked — … (cap 3)"); nach `whenFreeTtlSec` fällt eine Nachricht als `dropped`
  („expired — …").
- **Receipt nachlesen:** `GET /send/<sendId>` → `{receipt}` (parked · delivered · dropped ·
  uncertain, mit `reason`); 404, wenn dieser Prozess die Id nie geparkt hat. Gehalten werden die
  letzten 50 abgeschlossenen.
- **Prozesslokal:** ein Serverneustart verwirft geparkte Texte ungesendet. Im Audit-Trail steht je
  Park eine `send_parked`-Zeile (`phase:"entry"`) und je Ende eine (`phase:"end"`, `delivery`) —
  mit Länge, nie mit Text.
- **Sichtbar:** `GET /api/sessions` trägt am Slot `parkedSend:{count, draftChars, since}` (fehlt, wenn
  nichts wartet). Das Board zeigt `⏳N` an der Slot-Zeile; die Pane-Sicht nennt über dem Eingabefeld
  die Zeichenzahl des blockierenden Entwurfs.

## stalled — `GET /api/sessions` (OWNER-Route, nicht `/api/self/*`)

Sie steht hier, weil sie die eine Stelle ist, an der die Flotte sagt **„diese Lane arbeitet nicht
mehr"** — und weil dieser Fakt bis zum 2026-09-17 nur auf einer Route lag, die in der heutigen
Aufstellung niemand las.

**Die Regeln stehen NICHT hier.** Sie stehen in `lane-signals.ts#STALLED_RULES`, und `STALLED_PROSE`
komponiert die Prosa-Zeile des Digest-Workers aus derselben Liste. Eine zweite Fassung in dieser
Datei wäre genau der Fehler, den die Komposition dort verhindert; wer die Klauseln braucht, liest
`rg -n 'STALLED_RULES' lane-signals.ts`. Die Schwelle ist `FLEET_STALLED_IDLE_MS`
(`server.ts#STALLED_IDLE_MS`, Default 30 min; auf dieser Maschine 20 min in der gitignorierten
`.env`) — ablesen, nie erinnern.

**Der Befund, der den Träger verschob** (gemessen 2026-09-16/17, nicht übernommen): `stalled` und
`stalledSince` wurden AUSSCHLIESSLICH in `server.ts#stewardSlotsView` gesetzt, also nur auf
`GET /api/steward/sessions`. Diese Route verlangt `FLEET_STEWARD_TOKEN`, und `ensureSlot` backt das
Token nur in eine Pane, deren Label `⚙ steward` ist (`docs/steward.md`, Korrektur 2026-07-25). Am
2026-09-17 trug **0 von 11 aktiven Slots** dieses Label, während 3 Lanes und 5 MAIN-/Orchestrator-
Sessions `/api/sessions` pollten. Ein Fakt, dessen einziger Zweck das Gesehenwerden ist — der
Kommentar im Code sagt es selbst: *„it exists so a stopped lane can be SEEN, and counted, at all"* —
lag auf der einen Route, die niemand lesen konnte. Das ist ein **Erreichbarkeitsdefekt**, nicht die
bewusst offene Frage, was auf `stalled` hin geschehen soll. Belegte Kosten: Lane `c3d4b7df` stand am
2026-09-16 2 h 07 min eingefroren und hielt einen von drei Lane-Plätzen.

**Die Korrektur ist die, die `deployGap`/`bundleStale` schon bekommen haben** (ihr Kommentar in
`server.ts` nennt den Anlass: 23 min auf altem Code, für den Owner unsichtbar): den Fakt dort
servieren, wo die Prinzipale, die handeln können, ohnehin hinsehen — durch **dieselbe Funktion**,
nie durch eine zweite Kopie. Diese Funktion ist `server.ts#stalledFacts`; `stewardSlotsView` und die
Slot-Zeile von `GET /api/sessions` spreizen beide ihr Ergebnis. `e2e/pins.ts` hält die Regel
mechanisch: `laneStalled`/`laneStalledSince` werden im Server-Universum an GENAU zwei Stellen
gerufen, beide innerhalb von `stalledFacts`.

**Die Form auf dem Poll:**

- `stalled: true` — nur auf einer Zeile, für die das Prädikat hält. **Bei `false` fehlt der Key**,
  wie bei `harness`/`effort` (`docs/data-saver.md` §1). Das ist hier nicht bloß billig, sondern
  ehrlich: `laneStalled` faltet jeden UNBEKANNTEN Fakt ohnehin auf `false`, abwesend und `false`
  sagen also denselben Satz („nicht als festgefahren bekannt"). Unbedingt getragen kostete das Paar
  rund 590 B der ~1 300 B, die das gemessene 14-KiB-Budget frei hat (`e2e/tasks.ts`).
- `stalledSince: <epoch ms>` — die Zeitstempel-Stufe, ebenfalls weggelassen, wenn `null`. Sie geht
  non-null, LANGE bevor der Boolean kippt (Muster von `doneLookingSince`): „die Fakten liegen vor,
  nur die Uhr läuft noch". Gegen `now` derselben Antwort rechnen — der Server stempelt beide aus
  einem Takt.
- **Kein Aktuator.** Kein Tick liest das Feld, es gibt keinen Auto-Kill und kein Nudge. Die
  Doktrin-Stufe bleibt `record → display`; die Beweisschwelle des Briefs (10 owner-adjudizierte
  Instanzen vor jeder Handlung, `briefs/lane-stalled-fact.md`) war genau das, was unerreichbar
  blieb, solange niemand zählen konnte.
- **Nicht auf dem Board gerendert.** Der Fakt reitet auf dem Poll, den der Client ohnehin liest; die
  UI-Entscheidung (wo, welches Glyph, ob sie alarmiert) ist bewusst nicht mitgetroffen worden.

**Was auf der Steward-Route BLEIBT** — und damit die andere Hälfte der Antwort: `doneLooking`,
`doneLookingSince`, `hostCommitLooking`, `observed`, `alive`, `gitOp`, `merge`, `mission`, `task`
und `transcriptFact` werden weiterhin nur von `stewardSlotsView` serviert. **Der besetzte
Steward-Sitz ist die Voraussetzung, sie zu lesen** — ein Slot mit dem Label `⚙ steward`, gesetzt
BEIM `open` (`docs/steward.md`, „How to actually create one"), sonst bekommt die Pane das Token
nie. Ohne diesen Sitz sind diese Felder berechnet und unadressiert, genau wie `stalled` es war; wer
einen davon braucht, hebt ihn nach demselben Muster oder besetzt den Sitz.

## apiStall — `GET /api/sessions` (OWNER-Route, nicht `/api/self/*`)

Eine claude-Session, deren letzte Runde an der API starb („API Error: 529 Overloaded", „Server error
mid-response", „Connection lost mid-response") und die seitdem idle steht. Anlass (Owner 2026-09-22:
Lanes, die an API-Fehlern hängen, sollen sich automatisch erkennen und beheben lassen): drei
Lanes standen in derselben Nacht hinter solchen Fehlern, eine ~55 min, bis ein Mensch „resume"
schickte.

**Die Quelle ist das Transkript, nie der Pane-Text.** Claude Code schreibt die Fehler-Runde als
assistant-Zeile mit `isApiErrorMessage:true`, `message.model "<synthetic>"` und einer usage aus
lauter Nullen. `server.ts#readClaudeTail` liest sie aus DEMSELBEN Tail-Read wie `ctx`
(`server.ts#contextReading`, ein Cache-Eintrag, kein zweiter Dateizugriff je Poll).

**Nebenbefund, mit behoben:** `server.ts#readUsedTokens` nahm bis dahin die letzte usage-Zeile —
also genau diese Nullen — und der Poll meldete `ctx` 0 % bei einem Footer von 41 %. Fehler-Runden
und `<synthetic>`-Zeilen zählen für den Zähler nicht mehr; `ctx` bleibt auf der letzten ECHTEN Runde.

**Die Form:**

- `apiStall: {since, text, kind}` — `since` = Zeitstempel der Fehler-Zeile (epoch ms), `text` = ihr
  Meldungstext (max. 300 Zeichen), `kind` = ihr `error`-Feld (`server_error`, `rate_limit`,
  `authentication_failed`, `invalid_request`, …) oder `null`. Gesetzt GENAU dann, wenn die LETZTE
  assistant-Zeile des Transkripts die Fehler-Runde ist UND die Pane seit 10 s nichts gemalt hat
  (`server.ts#API_STALL_QUIET_MS`; eine nie beobachtete Pane gilt als „unbekannt", nicht als idle).
  Eine spätere echte assistant-Zeile beendet den Fakt.
- **Auf `/api/sessions` fehlt der Key, wenn der Wert `null` wäre** — die `stalled`-Regel oben
  (`docs/data-saver.md` §1): abwesend heißt „nicht als API-blockiert bekannt". Auf
  `GET /api/steward/sessions` steht `apiStall` auf JEDEM Slot, `null` inklusive.
- **Nur claude.** Ein Harness ohne diese Markierung (Codex, pi, pi-zai) hat keinen `tail`-Leser; dort
  ist der Fakt ungemessen und fehlt — nie eine Aussage „kein Fehler".

**Der optionale Aktuator, `FLEET_API_STALL_RESUME`** (`server.ts#tickApiStallResume`): Default AUS;
ein unerkannter Wert ist AUS und sagt es mit einer Logzeile (Form von `FLEET_LANE_AUTOCLOSE`);
scharf schalten ist ein Owner-Akt in der srv-Zeile von `watchdog.sh`. Scharf: 90 s nach der
Fehler-Zeile ein `resume` per `sendText` (Occupant-Pin: `openedAt` + `sessionId` wie beim Befund,
sonst nichts), höchstens 2 Versuche je Stall, der zweite 90 s nach dem ersten; jeder Versuch ist eine
`send`-Zeile im Audit mit `path:"api-stall-resume"`. Danach bleibt `apiStall` stehen. Zwei
Lesarten, die der Code festlegt:

- **Budget je Stall, nicht je Zeile.** Ein `resume` in denselben Ausfall schreibt eine NEUE
  Fehler-Zeile; je Zeile gezählt liefe ein anhaltender 529 endlos im 90-s-Takt. Das Budget kommt
  erst zurück, wenn wieder eine echte assistant-Zeile gelesen wird (oder die Besetzung wechselt).
- **Nur `kind: "server_error"`.** `rate_limit` und `authentication_failed` löst kein `resume`, und bei
  `invalid_request` (Safeguard-Verweigerung) schickte es genau die markierte Runde erneut. Diese
  bleiben als `apiStall` sichtbar und werden nie beschrieben.

## trace — `GET /api/trace?task=<id>` (OWNER-Route, nicht `/api/self/*`)

Die Spur EINER Queue-Zeile als `TraceEvent`-Folge, sortiert nach `at` (Overhaul S5, erster Schnitt;
`trace-index.ts#buildTrace`). Eine **Projektion**: kein Schreiber, keine neue Datei, kein Feld an einem
Ledger. Jedes Ereignis kommt aus einer Zeile, die ein bestehender Schreiber angehängt hat, und zeigt per
`detailRef` auf sie, statt sie zu kopieren — Report-Text, `verify.out`, Audit-`out` und Task-Text
erreichen kein Ereignis.

```
curl -s -H "authorization: Bearer $FLEET_TOKEN" "http://<fleet-host>:<port>/api/trace?task=<id>"
```

**Quellen:** `audit.jsonl` in ALLEN DREI Generationen (`.archive`, `.1`, aktiv — `readLedger` liest nur
zwei, deshalb war die Zeit vor der zweiten Rotation für den Dossier unsichtbar, K5 Ä1),
`lane-outcomes.jsonl`, `post-land-audits.jsonl`, `fleet-reports.jsonl` (je Report ein Ereignis mit seiner
Art im `kind`, die Entscheidung ein eigenes), `tasks-archive.jsonl` (die Zeile, wenn
sie `fleet.json` verlassen hat), die Land-Notizen `git notes --ref=fleet/land` und `git log base..head`
der Lane (mit Dateiliste). Eine Rotation zwischen zwei Generationslesungen wiederholt den Lesevorgang
(Inode vorher/nachher), statt eine Generation zu verlieren.

**Die Form:** `{result:"trace", task, row, anchorAt, events[], horizon[], coverage[]}`.

- `TraceEvent{source, kind, at, refs, files[], edge?, detailRef?}`. `kind` ist
  `<familie>.<verb>[.<art>]` aus einer offenen Menge (`trace-index.ts#TRACE_FAMILIES`: `task lane land
  audit report commit send event`) — z. B. `lane.opened` (der `slot_open` des Lane-Worktrees = Dispatch),
  `task.dispatched` (▸ start), `lane.landed`, `land.gate.green` (Land-Notiz), `audit.red`,
  `report.filed.needs-main`, `report.decided.accepted`, `commit.lane`; ein Audit-Ereignis ohne eigenen
  Namen bleibt `event.<name>`. `refs` trägt jeden bekannten Schlüssel aus
  `{task, slot, openedAt, branch, sha, program, session, call, parent}` — `session`/`call`/`parent` sind
  für die Transkript-Quellen (T1) reserviert, damit sie ohne Schemawechsel dazukommen. `openedAt` steht
  nur, wo es BEWIESEN ist (die gerade laufende Lane, eine `main-direct`-Zeile), nie aus
  `slot_open.ts` gleichgesetzt. `files[]` leer heißt „kein Pfad belegt", nicht „nichts geschrieben".
- `edge{from, to, channel}` nennt AKTOREN mit ihrer Tür daneben (`via`): ein Report läuft
  `lane → main` (`fleet-report`), seine Entscheidung `occupant → lane` (`fleet-report.decision`), ein
  `send` `unknown → lane` — der Absender steht auf keiner Audit-Zeile. Die Owner-Tür beweist ein Token,
  keinen Menschen: sie heißt `{kind:"unknown", via:"owner credential"}` (S2 macht das ehrlich).
- `detailRef{source, locator, fp?}`: `locator` = `<datei><gen>@<offset>+<bytes>` bzw. `<repo>@<sha>`,
  `fp` = die ersten 16 Hex des sha256 der Zeile. Nach einer Rotation liegt die Zeile unter anderem
  Offset; sie wird über `fp` wiedergefunden, und ein Zeiger, dessen Bytes nicht mehr darauf hashen, ist
  veraltet — nie ein anderer Inhalt unter demselben Zeiger.
- `horizon[]` je Quelle: `{source, state:"read", oldestAt, newestAt?, rows?, malformed?, generations?,
  repo?, clock}` oder `{source, state:"unmeasured", reason, clock}`. `clock` nennt die Uhr (Server-
  Wallclock für die Ledger, Committer-Uhr für `git-log`) — zwei Uhren, keine Kausalität aus Gleichstand.
  Eine kaputte Zeile zählt in `malformed`, nie still verworfen.
- `coverage[]` je Quelle, gegen `anchorAt` (Anlage der Zeile, sonst ihr frühestes Ereignis): `read`
  (die Quelle reicht über das ganze Leben der Zeile — eine Null dort ist eine echte Null), `partial`
  (beginnt später; was sie hält, steht da), `unmeasured` (nicht lesbar, oder beginnt später und hält
  nichts). **Eine Zeile älter als jeder Horizont antwortet mit den Quellnamen, nie mit einer leeren
  Liste**; eine unbekannte id ist 404 `unknown-task` mit `searched` und `horizon`, eine ungültige 400.

**Wie `audit.jsonl`-Zeilen zugeordnet werden** — vier Regeln, jede eine Tatsache über einen Schreiber,
keine Textsuche: das Feld `taskId`; die FÜHRENDE id der Ereignisse, deren Schreiber `detail` mit der
Zeilen-id beginnt (`trace-index.ts#LEAD_ID_EVENTS`); ein `task=<id>`-Token; das SLOT-FENSTER der Lane
(`slot_open` mit dem Worktree-Pfad bis zum nächsten `slot_open` desselben Slots — ein recycelter Slot
gehört ab da jemand anderem).

**Grenzen dieses Schnitts:** ein Wellen-Folger wird nicht gefunden (seine Lane steht unter der id des
Kopfes, wie bei `/api/lane?task=`); der Tick-Dispatch schreibt kein Ereignis mit taskId (K5 Ä2), der
Dispatch ist `lane.opened`; Kommunikation außerhalb von Report und `send` (Inbox, Messages, Attention,
Clarifications als Inhalt), Session-Profil, Datenschicht-Antworten und Tool-Calls (T1–T3, T6–T8) sind
spätere Schnitte. Kosten gemessen am 2026-09-26 gegen die echten Ledger (≈ 27 MB): 120–350 ms je Aufruf,
auf Abruf, nie aus einem Poll. Owner-only durch POSITION (unter dem Token-Gate wie `/api/lane`).


## Owner performance ledger — `/api/perf`

`POST /api/perf` accepts a JSON array (also a `sendBeacon` Blob of type `application/json`),
1–50 records, at most 64,000 bytes. Both methods require the existing Owner cookie; a bearer,
query token, self token or share credential alone cannot write or read this ledger. The host and
Origin guards still apply. Each record contains `j` (`J1`–`J4`), `ms`, `clientMs`, `serverMs`,
`netMs`, `dev` (`mobile`/`desktop`), `saver`, numeric bundle `v`, active `slots` and `ok`.
Failures have all four duration fields `null`, never zero. Unknown server/network components
are `null`; optional `attrs.serverMs` names `ws-seed-unmeasured` or `timing-unavailable`.
Only the declared numeric/boolean/enum attributes are accepted, never text, paths or content.
The server supplies `at`; a client cannot choose the ledger timestamp.

The client buffers at most 100 records, flushes every 60 seconds and when hidden, using only
same-origin `/api/perf`. A failed beacon queue operation retains the buffer. The private
`perf.jsonl` rotates before an append would exceed 1,000,000 bytes into `perf.jsonl.1`, replacing
the previous generation. Both are gitignored; no archive grows indefinitely. A read failure
is an error, not an empty measurement. A beacon accepted by the browser is not a server receipt.

`GET /api/perf?since=<epoch-ms>&until=<epoch-ms>` reads both generations within the inclusive
interval (defaults: 0 through now). It returns total `n`, background `hidden`, `since`, `until`,
`records` and `groups` by `j × dev × v`. Groups report successful foreground `n`, `failed`,
`hidden`, and p50/p75/p95 of successful foreground `ms`, using
nearest rank (`ceil(q*n)-1` in the sorted array). An empty interval returns `n:0`, `records:[]`,
`groups:[]`; an error-only group has `n:0`, `failed>0` and null percentiles.

J1 runs from the navigation origin to the first paint after server-backed sidebar rendering and
an enabled composer. If disabled at the first data paint, measurement alone observes its disabled
attribute until the first enabled paint; after 30 seconds it fails with
`attrs.reason:"composer-timeout"`. A thrown initial fetch fails once with `fetch-error`, and an
HTTP refusal with `http-error`. A tab hidden at any point from start through the final paint marks
`attrs.hidden:true`; these records remain in the ledger and raw response, but their durations are
excluded from the default percentiles. `hidden` counts all such records and can overlap `failed`.
No duration is corrected for background time. J2 runs from the row event timestamp to a painted chat (shelf or initial
fetch), or the completed first xterm seed write and paint. Terminal J2 has no server/network
breakdown: its seed arrives after upgrade; this slice adds no WebSocket frame. J4 starts at the
chat toggle or an assigned chat's shelf miss; it ends after the initial `after=0` render and paint.
An already loaded chat records the visible shelf hit. Periodic refreshes and delta polls create
no additional journey rows. Superseded/failed starts produce one failed row.

J3 records the send response duration as `ms`; `attrs.bubbleMs` measures the pending bubble's
first paint separately (`null` in terminal view), and `attrs.responseMs` names the response.
`attrs.transcriptMs` is separate and remains null if the transcript has not arrived before the
buffer is sent. It never delays sending or creates another journey record. `clientMs` is the
remaining total after server and network components, not the bubble measurement. Resource
Timing supplies fetch duration, encoded bytes and `serverTiming`; the header is the fallback
when Resource Timing is unavailable (network time then remains null). J1 also records HTML/bundle bytes and cold/warm cache state.

`/api/sessions`, `/api/slots/:id/transcript`, `/api/slots/:id/brief` and `/send` expose
`Server-Timing: total;dur=<ms>` through the existing HTTP finish path (including compression).
Send additionally exposes exclusive `queue`, `ready`, `paste`, `settle`, `arrival`, `submit`,
`accept`, `cleanup` phases when reached. No timing header includes paths, tokens or contents.
Request/body semantics, delays, acceptance checks, render paths and poll cadence are unchanged.
Surfaces: HTTP wire/server/client/reverse-state apply; dashboard display and WebSocket wire are
not applicable; guests and non-Owner telemetry are unsupported. Checks live in `e2e/slots.ts`
and `e2e/transport.ts`.

## Was der Start eines Sitzes ohne stehende Rolle über seine Türen sagt (F3, 2026-10-30)

Ein Sitz mit Self-Token außerhalb von Fleets Repo startete ohne ein Wort darüber, was das Token öffnet. Jetzt trägt sein eigener Start:

- **Die Zeile der Server-Rechte** (`FLEET SERVER RIGHTS (checked at Fleet's doors): …`, die erste Zeile von `server/tuer-rechte.ts#rechteZeilen`): bei Claude
  Code am `--append-system-prompt` vor dem Satz der vier Schalter (`SeatStart.rechte`), bei einem pi-Sitz in seiner Start-Datei, in jedem Ordner und
  auch mit `bibliothek: false`. Der Zaun („FLEET'S FENCE …“) bleibt Auskunft der Fassung. **Codex** liest weder Start-Block noch Flag: dort steht die Zeile
  nicht (offen). Die Fassung führt die Zeile als `systemzusatz` mit ihrer Quelle; im eigenen Setup war dieser Abschnitt leer, **darum ändert sich der
  Start-Hash** eines solchen Sitzes, und die „Darf“-Spalte nannte die Zeile schon vorher, ohne dass der Start sie trug.
- **`fleet-doors` als Skill-Zeile** (`server/sitz-wissen.ts#mitTuerenSkill`): im Kontext nur seine `useWhen`-Zeile,
  der Text (der schmale Tür-Kern) erst beim Aufruf; die weiteren Tür-Packs (`fleet-doors-seats`,
  `fleet-doors-forming-roles`, `fleet-doors-setups`, `fleet-doors-tools`, `fleet-doors-own-roles`) stehen auf Wahl und
  Ausleihe. Für jeden fremden Sitz mit Self-Token, auch mit einer Liste ohne ihn, mit `bibliothek: false` und für
  einen Sitz aus einer Datei (`sitz`): die Zeile gehört dem Token, nicht der Wahl der Bibliothek. Wer `fleet-doors`
  wählt, bekommt es wörtlich im Start (und nicht zusätzlich als Skill). `setting-up-agents` kommt nicht mehr über
  `mitTuerenSkill`, sondern auf Wahl oder Ausleihe vor dem Öffnen (`GET /api/self/context/setting-up-agents`); nur sein
  Moment (`## Leading the work`) reist in der Antwort nach dem ersten `POST /api/self/seats/open` je Belegung mit (nicht
  an `branches/open`); `setting-up-agents`
  und `system-concept` tragen `seat-choice` und kommen im Fleet-Repo weiter von selbst.
