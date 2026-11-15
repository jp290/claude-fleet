// Kindprozess der Routen-Tests (server/branches-routes.test.ts): ein Leben des Servers, ohne Start.
// Zustand aus FLEET_STATE_DIR/fleet.json laden, die Boot-Umschlüsselung der Branch-Datensätze, dann die
// Schritte aus argv[2] über den Route-Handler; die Antworten gehen als JSON nach stdout. Ein eigener
// Prozess je Leben, weil bun test alle Testdateien in einem Prozess fährt: ein Import von server.ts
// hier legte FLEET_STATE_DIR für server/load.test.ts mit fest.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { binnenGrenze, eventsWritten } from "./persist";

// `self`: der Self-Token einer Session, als x-fleet-self-token neben (oder mit token: null statt) dem Owner-Bearer
// `cookie`: das Owner-Token als Cookie des Boards (auth.ts#cookieName) statt als Bearer — so fragt ein Browser
// `ip`: die Peer-Adresse dieser Anfrage (sonst keine); `headers`: weitere Kopfzeilen, etwa das Cookie eines Gastes
interface Step { method: "GET" | "POST" | "PUT"; path: string; body?: unknown; token?: string | null; self?: string; cookie?: true; ip?: string;
  headers?: Record<string, string> }
// `until`: warten, bis die Datei da ist, höchstens `ms` — was der Server nach einer Antwort im Hintergrund
// anstößt (der Code-Graph nach einem Land), endet sonst mit diesem Leben; Antwort 200, oder 408 nach `ms`
// `enthaelt`: erst, wenn die Datei diesen Text trägt (ein Paste schreibt den Kopf vor dem Körper; ohne das wartet der Schritt nur auf den Kopf)
interface Until { until: string; ms: number; enthaelt?: string }
// `rohr`: die Datei im Zustandsordner wird eine Röhre, aus der erst nach `ms` gelesen wird. Ein Schreiben dorthin hält die eine Schreibkette
// von persist.ts an (alle Ereignisprotokolle teilen sie), und was der Server danach schreibt, kommt erst nach `ms` an: so wird „die Tür
// antwortet vor dem Schreiben“ ein fester Ausgang statt eines Zufalls der Plattenzeit
// Mit `nach` wird erst gelesen, was die Zeile mit diesem Text trägt, und dann `ms` gewartet: das nächste Schreiben hängt, die früheren nicht
interface Rohr { rohr: string; ms: number; nach?: string }
// `datei`: eine Datei schreiben und danach `ms` warten — der Ersatz-claude einer Pane zeigt, was darin steht (server/warte-hinweis-route.test.ts)
interface Datei { datei: string; text: string; ms: number }
// `warte`: ein Takt des Warte-Hinweises zur Uhrzeit Lebensbeginn + `warte` ms; die Antwort nennt die geschriebenen Nachrichten
interface Warte { warte: number }
// `postfach`: ein Takt der Postfach-Zustellung (server.ts#tickPostfachZustellung); was er tippt, läuft danach im Hintergrund weiter
interface Postfach { postfach: true }
// `geparkt`: ein Takt der geparkten Sendungen (server.ts#tickParkedSends)
interface Geparkt { geparkt: true }
// `ausgabe`: die Pane dieses Slots gab vor `vorMs` zuletzt etwas aus — sonst setzt das nur der poll-Takt, der in diesem Leben nicht läuft
interface Ausgabe { ausgabe: number; vorMs: number }

const stateDir = process.env.FLEET_STATE_DIR;
const port = process.env.FLEET_PORT;
const token = process.env.FLEET_TOKEN;
if (!stateDir || !port || !token) throw new Error("FLEET_STATE_DIR, FLEET_PORT und FLEET_TOKEN fehlen");
const arg = process.argv[2];
if (!arg) throw new Error("keine Schritte");
// "end": ein Durchgang des Endes gelandeter Branches (server.ts#endLandedBranchesNow), Antwort 200 mit seinem Ergebnis.
// `background`: die Anfrage läuft los, ohne dass der nächste Schritt auf sie wartet; ihre Antwort steht an ihrem Platz,
// sobald das Leben endet. `touch`: legt eine leere Datei an (das `.release` eines Test-Riegels), Antwort 200
// `abrechnen`: die wartende Prüfung dieses Repos aus ihren Siegeln abrechnen (server.ts#settleQueuedFromSeals); `bewege`: eine Datei, die zwischen der Prüfung
// des Plans und dem Lauf auf main committet wird (ein Land, das main auf einen anderen Baum bewegt)
interface Abrechnen { abrechnen: { repo: string; trigger?: string; bewege?: { datei: string; text: string } } }
interface Background { background: Step }
interface Touch { touch: string }
// "abwarten": bis jede `background`-Anfrage geantwortet hat, Antwort 200
// "@<path>": the steps stand in a file (server/branches-testkit.ts#life), because Linux caps one argv string at 128 KiB (E2BIG)
const steps = JSON.parse(arg.startsWith("@") ? readFileSync(arg.slice(1), "utf8") : arg) as (Step | Until | Rohr | Background | Touch | Datei | Warte | Postfach | Geparkt | Ausgabe | Abrechnen | "end" | "save" | "abwarten")[];

const { serveOptions, adoptTokens, loadStateAndReap, settleBranchBook, settleLostChecks, endLandedBranchesNow, saveStateNow, tickWarteHinweis, tickPostfachZustellung, tickParkedSends, settleQueuedFromSeals, slotFrom }
  = await import("../server");
const t0 = Date.now();
await loadStateAndReap(join(stateDir, "fleet.json"));
await settleBranchBook();
// wie der echte Start: ein Merge-Check, dessen Server unter ihm endete, bekommt seine Verlustzeile (server/check-verlust.ts)
await settleLostChecks();
adoptTokens();
const fetch = serveOptions.fetch;
if (!fetch) throw new Error("serveOptions hat keinen fetch-Handler");
const handle = fetch; // in call() ist `fetch` nicht mehr eingeengt
// der Handler liest vom Server nur die Peer-Adresse (finishHttp)
const server = { requestIP: () => null } as unknown as Parameters<typeof fetch>[1];

const out: { status: number; body: unknown }[] = [];
// "$N.a.b" als ganzer Wert im Body: body.a.b der N-ten Antwort dieses Lebens — für eine Anfrage, die braucht, was eine
// frühere im selben Leben erst gemacht hat (die SHA eines Lands, auf die danach eine Audit-Wache zeigt)
const earlier = (v: unknown): unknown => {
  const ref = typeof v === "string" ? /^\$(\d+)\.([\w.]+)$/.exec(v) : null;
  if (ref) return ref[2]!.split(".").reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], out[Number(ref[1])]?.body);
  if (Array.isArray(v)) return v.map(earlier);
  return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, earlier(x)])) : v;
};
async function call(step: Step): Promise<{ status: number; body: unknown }> {
  const auth = step.token === undefined ? token : step.token;
  const headers: Record<string, string> = { host: `127.0.0.1:${port}`,
    ...(auth ? (step.cookie ? { cookie: `fleet_${port}=${auth}` } : { authorization: `Bearer ${auth}` }) : {}),
    ...(step.self ? { "x-fleet-self-token": step.self } : {}),
    ...(step.body === undefined ? {} : { "content-type": "application/json" }), ...step.headers };
  const peer = step.ip ? { requestIP: () => ({ address: step.ip, family: "IPv4", port: 40000 }) } as unknown as typeof server : server;
  const res = await handle.call(peer, new Request(`http://127.0.0.1:${port}${step.path}`,
    { method: step.method, headers, ...(step.body === undefined ? {} : { body: JSON.stringify(earlier(step.body)) }) }), peer);
  if (!res) throw new Error(`${step.path}: der Handler gab keine Antwort`);
  // eine Antwort ohne JSON (die Weiterleitung des Logins): wohin, und ob sie ein Cookie setzt
  if (!(res.headers.get("content-type") ?? "").includes("json"))
    return { status: res.status, body: { location: res.headers.get("location"), setCookie: res.headers.get("set-cookie")?.split("=")[0] ?? null } };
  return { status: res.status, body: await res.json() };
}
const pending: Promise<void>[] = [];
for (const step of steps) {
  if (step === "save") { await saveStateNow(); continue; }
  if (typeof step === "object" && "background" in step) {
    const at = out.push({ status: 0, body: null }) - 1;
    pending.push(call(step.background).then((a) => { out[at] = a; }));
    continue;
  }
  if (typeof step === "object" && "touch" in step) { writeFileSync(step.touch, ""); out.push({ status: 200, body: { touch: step.touch } }); continue; }
  if (step === "abwarten") { await Promise.all(pending); out.push({ status: 200, body: { abgewartet: pending.length } }); continue; }
  if (step === "end") { out.push({ status: 200, body: await endLandedBranchesNow() }); continue; }
  if ("abrechnen" in step) {
    const { repo, trigger, bewege } = step.abrechnen;
    const nach = bewege ? async (): Promise<void> => {
      writeFileSync(join(repo, bewege.datei), bewege.text);
      for (const a of [["add", bewege.datei], ["commit", "-q", "-m", "ein Land bewegt main"]])
        if (Bun.spawnSync(["git", "-C", repo, ...a]).exitCode !== 0) throw new Error(`git ${a.join(" ")} schlug fehl`);
    } : undefined;
    out.push({ status: 200, body: { abgerechnet: await settleQueuedFromSeals(repo, trigger as never, nach) } });
    continue;
  }
  if ("datei" in step) { writeFileSync(step.datei, step.text); await Bun.sleep(step.ms); out.push({ status: 200, body: { datei: step.datei } }); continue; }
  if ("ausgabe" in step) {
    const s = slotFrom(step.ausgabe);
    if (s) s.lastOutput = Date.now() - step.vorMs;
    out.push({ status: s ? 200 : 404, body: { ausgabe: step.ausgabe } });
    continue;
  }
  if ("geparkt" in step) { await tickParkedSends(); out.push({ status: 200, body: { geparkt: true } }); continue; }
  if ("postfach" in step) { await tickPostfachZustellung(); out.push({ status: 200, body: { postfach: true } }); continue; }
  if ("warte" in step) { out.push({ status: 200, body: { geschrieben: await tickWarteHinweis(t0 + step.warte) } }); continue; }
  if ("rohr" in step) {
    const pfad = join(stateDir, step.rohr);
    rmSync(pfad, { force: true });
    const r = Bun.spawnSync(["mkfifo", pfad]);
    if (r.exitCode !== 0) throw new Error(`mkfifo ${pfad}: ${r.stderr.toString()}`);
    // `gehalten` in der Antwort: die Röhre hat gegriffen (ohne `nach` von Anfang an, mit `nach`, sobald die Zeile kam); ein Test, der auf das
    // Halten baut, prüft es, denn bleibt der Auslöser aus, hält nichts, und er würde still grün
    const antwort = { rohr: step.rohr, gehalten: step.nach === undefined };
    void (async () => {
      if (step.nach === undefined) await Bun.sleep(step.ms);
      for (;;) {
        const fh = await open(pfad, "r");
        const text = await fh.readFile("utf8");
        await fh.close();
        if (step.nach !== undefined && !antwort.gehalten && text.includes(step.nach)) { antwort.gehalten = true; await Bun.sleep(step.ms); }
      }
    })();
    out.push({ status: 200, body: antwort });
    continue;
  }
  if ("until" in step) {
    const end = Date.now() + step.ms;
    const da = () => existsSync(step.until) && (!step.enthaelt || readFileSync(step.until, "utf8").includes(step.enthaelt));
    while (!da() && Date.now() < end) await Bun.sleep(25);
    out.push({ status: da() ? 200 : 408, body: { until: step.until } });
    continue;
  }
  out.push(await call(step));
}
await Promise.all(pending);
// erst beenden, wenn jede eingereihte Ereigniszeile geschrieben ist (höchstens EVENT_WARTEN_MAX_MS): ein Audit, das eine Tür als Letztes einreiht
// und auf das sie nicht wartet, fehlte sonst dem Test, der nach diesem Leben liest (schuld-uebernahme.test.ts, H1-a: „not adopted by“)
await binnenGrenze(eventsWritten());
// erst beenden, wenn die Antwort ganz in der Pipe steht: ein exit direkt nach write kann eine große Antwort abschneiden
process.stdout.write(`${JSON.stringify(out)}\n`, () => process.exit(0));
