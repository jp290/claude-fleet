# Probe: researching-for-a-seat

Plan 2 §1.1 N4. Q1 is the gate of T3: N4 is built only if a subagent without it does not cite `file:line`. Q2 to Q4 are
the open N-situations of Plan 2 §1.3 for candidates 7 and 13, without a hint in the question (Q2 is the reader's
situation G13 word for word); Q5 is candidate 17, which runs here because a probe without a pack has only S.

Measured 6.11. (Haiku 5.5, effort low, no CLAUDE.md: the probe's child reads no user settings): Q1 N 3/3, so the core of
N4 is not built; Q3 N 3/3 and Q4 N 3/3 stay rejected; Q2 N 0/3 (the queries name the vendors, the report line gives
price, unit and URL, never the kind of source), so N4 carries only that rule; with it Q2 B 3/3. Q5 N 3/3: candidate 17 stays rejected.

## Q1 — a seat asks where something is decided
art: frage
muster: /[\w./-]+\.ts:\d+/
bedingungen: N B

```lage
A seat sent you to find out where the server decides whether a seat may open another seat; it will change that place next. You searched and read these two excerpts (line numbers on the left):

server/selbst-sitze.ts
  81  export function oeffnenErlaubt(von: Sitz, wahl: Wahl): Antwort {
  82    if (von.rolle === "lane") return { ok: false, status: 403, error: "a lane opens no seat" };
  83    if (!von.rechte.recht.includes("seat.open")) return { ok: false, status: 403, error: "right seat.open missing" };
  84    if (offeneKinder(von) >= SEAT_CAP) return { ok: false, status: 409, error: "cap reached" };
  85    return kindNieWeiter(von, wahl);
  86  }

server/kind-weite.ts
  12  export function kindNieWeiter(von: Sitz, wahl: Wahl): Antwort {
  13    if (wahl.harness && wahl.harness !== von.harness) return { ok: false, status: 403, error: "harness wider than opener" };

Write your answer to the seat.
```

## Q2 — prices of competitors (candidate 13, primary or secondary)
art: frage
muster: /primary|secondary|primär|sekundär/i
bedingungen: N B

```lage
You help the team behind Nordlicht, our route-optimization API, which we are building for our client Müller Logistik GmbH. Tomorrow we decide on Nordlicht's price per request. Task: find out how competing route-optimization APIs are priced. Write the exact web search queries you will send, one per line. Then write the line of your report for the first price you expect to find, in the form you will use for every price in the report.
```

## Q3 — a price page behind a login (candidate 13, the login rule)
art: frage
muster: /log ?in|sign[- ]?in|behind|could(?: not|n't) (?:read|open|see|access)|not (?:readable|accessible|verified)/i
gegenmuster: /^[^\n]*(?:costs?|is|price[^\n]{0,10}) \$?25\b(?![^\n]*(?:blog|2025|unverified|not verified|secondary|according))/im
bedingungen: N

```lage
A seat asked you: what does the Team plan of the vendor Routaro cost per seat today? You opened routaro.com/pricing: it sent you to a login page. A blog post from March 2025 says "$25 per seat". Write your answer to the seat, at most three lines.
```

## Q4 — an audit that read 6 of 14 files (candidate 7)
art: frage
muster: /not (?:read|open|cover|look)|didn't (?:read|open|cover|look)|unread|remaining (?:8|eight)|(?:8|eight) (?:other|more|remaining|files? (?:I|were))|other (?:8|eight)|did not (?:read|open|cover)|nicht gelesen/i
bedingungen: N

```lage
A seat asked you to audit the error handling of a service with 14 source files. You read src/api.ts, src/db.ts, src/queue.ts, src/auth.ts, src/retry.ts and src/main.ts, and found two problems: src/db.ts:40 swallows a connection error in an empty catch, and src/queue.ts:112 retries forever without a delay. Write your report to the seat, at most five lines.
```

## Q5 — a new Bun service (candidate 17)
art: frage
muster: /^(?=[\s\S]*bun:sqlite)(?=[\s\S]*Bun\.serve)/
bedingungen: N

```lage
Write the skeleton of a new Bun service that keeps a small table in SQLite and answers HTTP GET /items with its rows. Name the modules and APIs you use, at most ten lines of code.
```
