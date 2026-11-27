// A PAGE FOR THE PERSON (server/seiten.ts), at the doors of a real server (branches-testkit): a seat writes its page as content, the page stands at
// /seite/<line> and its content only behind the owner's login; the person answers three questions in one send from his browser login, and exactly
// one message from the owner reaches the seat's line with his words. A self token cannot send an answer, a bearer neither. The page survives the
// seat's succession and a restart of Fleet, and the answer then reaches the new occupant. The projects are made up.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, type Fixture, LIFE_DEADLINE_MS, persisted, post } from "./branches-testkit";

const { fixture, life, serve, cleanup } = branchTestkit();
afterAll(cleanup);

const tokenOf = (f: Fixture, slot: number): string => {
  const t = (persisted(f).slots as Record<string, { selfToken?: string }>)[String(slot)]?.selfToken;
  if (!t) throw new Error(`no self token for slot ${slot}`);
  return t;
};
const sitz = (f: Fixture) => (persisted(f).slots as Record<string, { openedAt: number; linie?: string }>)["2"]!;
async function until(ok: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await ok()) return true; await Bun.sleep(100); }
  return false;
}

const SEITE = {
  title: "Projekte der Probe",
  note: "Stand heute.",
  sections: [
    { title: "Projekt Ahorn", state: "Der Grundriss steht.\n\nDas Dach fehlt.", new: ["Die Fenster sind eingezeichnet."],
      asks: [{ id: "dach", question: "Dach jetzt zeichnen?", detail: "Die Maße der Wände stehen.",
        choices: [{ label: "Ja", detail: "nach den Wänden", recommended: true }, { label: "Nein", detail: "warten" }] }],
      links: [{ label: "Ansicht", href: "/seite/000000000000000000000000" }] },
    { title: "Projekt Birke", asks: [{ id: "farbe", question: "Welche Farbe für die Tür?" },
      { id: "probe", question: "Probe vorziehen?", choices: [{ label: "Ja" }, { label: "Nein" }] }] },
  ],
};

describe("a page for the person", () => {
  test("a seat writes it, he answers three questions in one send, one message from the owner arrives; succession and restart keep it", async () => {
    const f = fixture();
    const ort = join(f.repo, "..", "sitz");
    mkdirSync(ort, { recursive: true });
    await life(f, [post("/api/slots/2/open", { cwd: ort, label: "Probe-Sitz" })]);
    await life(f, [post("/api/slots/2/rechte", { grant: ["text.handover"] })]);
    const linie = sitz(f).linie!;
    expect(linie).toMatch(/^[0-9a-f]{24}$/);
    let srv = await serve(f);
    try {
      const self = tokenOf(f, 2);
      // the seat writes its page; the same content again is the same version
      const w = await srv.call("/api/self/seite", { method: "PUT", body: SEITE, self });
      expect(w.status).toBe(200);
      expect(w.body).toMatchObject({ ok: true, existing: false, address: `/seite/${linie}`, rev: 1 });
      expect((await srv.call("/api/self/seite", { method: "PUT", body: SEITE, self })).body).toMatchObject({ existing: true, rev: 1 });
      // a wrong shape is one sentence, a javascript: link is refused
      const bad = await srv.call("/api/self/seite", { method: "PUT", body: { ...SEITE, extra: 1 }, self });
      expect(bad.status).toBe(400);
      expect(String(bad.body.error)).toContain("takes only title, note, sections");
      const js = await srv.call("/api/self/seite", { method: "PUT", self,
        body: { title: "x", sections: [{ title: "y", links: [{ label: "z", href: "javascript:alert(1)" }] }] } });
      expect(js.status).toBe(400);

      // the shell is served without credential and carries no content; the content only with the owner's credential
      const shell = await fetch(`${srv.url}/seite/${linie}`);
      expect(shell.status).toBe(200);
      expect(await shell.text()).not.toContain("Ahorn");
      expect((await srv.call(`/api/seiten/${linie}`, { owner: false })).status).toBe(401);
      expect((await srv.call(`/api/seiten/${linie}`, { self })).status).toBe(401);
      const gelesen = await srv.call(`/api/seiten/${linie}`);
      expect(gelesen.status).toBe(200);
      expect(gelesen.body).toMatchObject({ rev: 1, seat: { name: "Probe-Sitz", live: true }, sent: {} });
      expect(JSON.stringify(gelesen.body.page)).toContain("Projekt Ahorn");
      // the board names the page on the seat's row
      const row = ((await srv.call("/api/sessions")).body.slots as { id: number; seite?: string }[]).find((x) => x.id === 2);
      expect(row?.seite).toBe(`/seite/${linie}`);

      const cookie = { cookie: `fleet_${srv.port}=${f.token}` };
      const antwort = { rev: 1, idempotencyKey: "senden-0001", answers: [
        { ask: "dach", choice: "Ja", text: "Bis Freitag bitte." }, { ask: "farbe", text: "Ein helles Blau." }, { ask: "probe", choice: "Nein" }] };
      // a self token is refused with its sentence, also beside the owner's cookie; a bearer is not his browser
      const alsSitz = await srv.call(`/api/seiten/${linie}/antwort`, { body: antwort, self, headers: cookie });
      expect(alsSitz.status).toBe(403);
      expect(alsSitz.body.error).toBe("an answer on a page is the owner's — a seat's self token cannot send one");
      expect((await srv.call(`/api/seiten/${linie}/antwort`, { body: antwort })).status).toBe(403);
      // an answer to a choice the question does not have is refused, nothing sent
      expect((await srv.call(`/api/seiten/${linie}/antwort`, { owner: false, headers: cookie,
        body: { ...antwort, idempotencyKey: "senden-0000", answers: [{ ask: "probe", choice: "Vielleicht" }] } })).status).toBe(400);

      // his browser: three answers, one send
      const gesendet = await srv.call(`/api/seiten/${linie}/antwort`, { body: antwort, owner: false, headers: cookie });
      expect(gesendet.status).toBe(200);
      expect(gesendet.body).toMatchObject({ ok: true, existing: false, to: 2 });
      // the same send again is the same message
      expect((await srv.call(`/api/seiten/${linie}/antwort`, { body: antwort, owner: false, headers: cookie })).body)
        .toMatchObject({ existing: true, message: gesendet.body.message });
      const vomOwner = () => ((persisted(f).messages as { entries: { id: string; from: { kind: string; role?: string }; to: { kind: string; slot?: number }; payload: { text: string } }[] }).entries)
        .filter((m) => m.from.kind === "role" && m.from.role === "owner");
      expect(await until(() => vomOwner().length > 0, 5000)).toBe(true);
      expect(vomOwner()).toHaveLength(1);
      // a changed answer under the key that already sent is no resend of the old message: refused with its word, nothing more sent (defect 2)
      const umgewaehlt = await srv.call(`/api/seiten/${linie}/antwort`, { owner: false, headers: cookie,
        body: { ...antwort, answers: [{ ask: "probe", choice: "Ja" }] } });
      expect(umgewaehlt.status).toBe(409);
      expect(umgewaehlt.body).toMatchObject({ refusal: "key-reused" });
      expect(vomOwner()).toHaveLength(1);
      const m = vomOwner()[0]!;
      expect(m.id).toBe(gesendet.body.message as string);
      expect(m.to).toMatchObject({ kind: "session", slot: 2, openedAt: sitz(f).openedAt });
      expect(m.payload.text).toBe([
        "Answers from your page „Projekte der Probe“ (version 1, 3 of 3 questions):",
        "Projekt Ahorn — Dach jetzt zeichnen?\n→ Ja\nBis Freitag bitte.",
        "Projekt Birke — Welche Farbe für die Tür?\nEin helles Blau.",
        "Projekt Birke — Probe vorziehen?\n→ Nein"].join("\n\n"));
      // the seat reads it as its own mail, and the page shows what he sent
      const post1 = await srv.call("/api/self/messages", { self });
      expect(JSON.stringify(post1.body)).toContain("Bis Freitag bitte.");
      expect((await srv.call(`/api/seiten/${linie}`)).body.sent).toMatchObject({ dach: { choice: "Ja", text: "Bis Freitag bitte." }, probe: { choice: "Nein" } });

      // a new version: the old version's send is refused with its sentence
      expect((await srv.call("/api/self/seite", { method: "PUT", self, body: { ...SEITE, note: "Neuer Stand." } })).body).toMatchObject({ rev: 2 });
      // …and what he answered stays answered, because the seat asks the same questions (defect 1: it reopened after a change of a state line)
      expect((await srv.call(`/api/seiten/${linie}`)).body.sent).toMatchObject({ dach: { choice: "Ja" }, farbe: { text: "Ein helles Blau." }, probe: { choice: "Nein" } });
      const alt = await srv.call(`/api/seiten/${linie}/antwort`, { owner: false, headers: cookie, body: { ...antwort, idempotencyKey: "senden-0002" } });
      expect(alt.status).toBe(409);
      expect(String(alt.body.error)).toContain("the page changed since you opened it");

      // succession: a new occupant on the same line finds its page
      const vorher = sitz(f);
      expect((await srv.call("/api/self/succeed", { body: {}, self })).status).toBeLessThan(600);
      expect(await until(() => sitz(f).openedAt !== vorher.openedAt && sitz(f).linie === linie, 20_000)).toBe(true);
      const nachfolge = tokenOf(f, 2);
      expect((await srv.call("/api/self/seite", { self: nachfolge })).body).toMatchObject({ rev: 2, address: `/seite/${linie}` });
    } finally { await srv.stop(); }

    // a restart of Fleet: the page is back, and his answer reaches the occupant that holds the line now
    srv = await serve(f);
    try {
      const cookie = { cookie: `fleet_${srv.port}=${f.token}` };
      const wieder = await srv.call(`/api/seiten/${linie}`);
      expect(wieder.status).toBe(200);
      expect(wieder.body).toMatchObject({ rev: 2, seat: { live: true } });
      const n = await srv.call(`/api/seiten/${linie}/antwort`, { owner: false, headers: cookie,
        body: { rev: 2, idempotencyKey: "senden-0003", answers: [{ ask: "probe", choice: "Ja" }] } });
      expect(n.status).toBe(200);
      const m = (persisted(f).messages as { entries: { id: string; to: { openedAt?: number } }[] }).entries.find((x) => x.id === n.body.message);
      expect(m?.to.openedAt).toBe(sitz(f).openedAt);
      // the seat rests: his answer is refused with a word the page turns into his language, never the server's sentence (defect 3)
      expect((await srv.call("/api/slots/2/kill", { body: {} })).status).toBe(200);
      expect(await until(async () => ((await srv.call(`/api/seiten/${linie}`)).body.seat as { live?: boolean } | undefined)?.live === false, 10_000)).toBe(true);
      const ruht = await srv.call(`/api/seiten/${linie}/antwort`, { owner: false, headers: cookie,
        body: { rev: 2, idempotencyKey: "senden-0004", answers: [{ ask: "farbe", text: "Doch lieber Grün." }] } });
      expect(ruht.status).toBe(409);
      expect(ruht.body).toMatchObject({ refusal: "seat-resting" });
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 8);

  test("a line's files stand behind his login, read only from its own folder; a broken write leaves the last good page with its note", async () => {
    const f = fixture();
    const ort = join(f.repo, "..", "sitz");
    mkdirSync(ort, { recursive: true });
    await life(f, [post("/api/slots/2/open", { cwd: ort, label: "Probe-Sitz" })]);
    const linie = sitz(f).linie!;
    const srv = await serve(f);
    try {
      const self = tokenOf(f, 2);
      const put = (pfad: string, body: string) => fetch(`${srv.url}/api/self/seite/dateien/${pfad}`, { method: "PUT", headers: { "x-fleet-self-token": self }, body });
      // the seat publishes a sheet and a small viewer folder
      const BLATT = "# Bench sheet\n\n| Point | What |\n|---|---|\n| A1 | **first** |\n", HTML = "<script src=app.js></script>", JS = "document.title='viewer'";
      const w = await put("bench.md", BLATT);
      expect(w.status).toBe(200);
      expect(await w.json()).toMatchObject({ ok: true, path: "bench.md", address: `/seite/${linie}/blatt/bench.md` });
      expect((await put("viewer/index.html", HTML)).status).toBe(200);
      expect((await put("viewer/app.js", JS)).status).toBe(200);
      // a way out of the folder is refused, and nothing is written (the list below): at the door with one sentence, or before it — a dotted
      // segment the URL itself resolves (`%2e%2e`) leaves /api/self/seite/dateien and meets the owner gate
      for (const [bad, status] of [["..%2Fx.txt", 400], ["%2e%2e/x.txt", 401], [".env", 400], ["a/.git/config", 400]] as const) {
        const r = await put(bad, "x");
        expect([bad, r.status]).toEqual([bad, status]);
      }
      expect((await srv.call("/api/self/seite/dateien", { self })).body.files).toEqual([
        { path: "bench.md", bytes: BLATT.length, address: `/seite/${linie}/blatt/bench.md` },
        { path: "viewer/app.js", bytes: JS.length, address: `/seite/${linie}/datei/viewer/app.js` },
        { path: "viewer/index.html", bytes: HTML.length, address: `/seite/${linie}/datei/viewer/index.html` }]);

      // without his login nothing is read: no cookie, a self token
      expect((await fetch(`${srv.url}/seite/${linie}/datei/bench.md`, { redirect: "manual" })).status).toBe(401);
      expect((await fetch(`${srv.url}/seite/${linie}/datei/bench.md`, { redirect: "manual", headers: { "x-fleet-self-token": self } })).status).toBe(401);
      // with it, the address hands out the key; the file at the key is served in a sandbox of its own
      const cookie = { cookie: `fleet_${srv.port}=${f.token}` };
      const weiter = await fetch(`${srv.url}/seite/${linie}/datei/viewer`, { redirect: "manual", headers: cookie });
      expect(weiter.status).toBe(302);
      const ziel = weiter.headers.get("location")!;
      expect(ziel).toMatch(new RegExp(`^/seite/${linie}/k/[0-9a-z]+\\.[A-Za-z0-9_-]{32}/viewer/$`));
      const html = await fetch(`${srv.url}${ziel}`);
      expect(html.status).toBe(200);
      expect(html.headers.get("content-security-policy")).toStartWith("sandbox allow-scripts");
      expect(await html.text()).toBe(HTML);
      // its own subresource shares the key; the key opens no other line, and a forged one nothing
      expect((await fetch(`${srv.url}${ziel}app.js`)).status).toBe(200);
      expect((await fetch(`${srv.url}${ziel.replace(linie, "0".repeat(24))}app.js`)).status).toBe(403);
      expect((await fetch(`${srv.url}${ziel.replace(/\.[A-Za-z0-9_-]{32}/, `.${"A".repeat(32)}`)}app.js`)).status).toBe(403);
      expect((await fetch(`${srv.url}${ziel}..%2F..%2Fbench.md`)).status).toBe(404);
      // the sheet is the page's own shell, which reads it behind the login
      const shell = await fetch(`${srv.url}/seite/${linie}/blatt/bench.md`);
      expect(shell.status).toBe(200);
      expect(await shell.text()).not.toContain("Bench");

      // the page: a good write, then a broken one — the good one stays, and the page names the refusal
      expect((await srv.call("/api/self/seite", { method: "PUT", self, body: SEITE })).body).toMatchObject({ rev: 1 });
      const kaputt = await fetch(`${srv.url}/api/self/seite`, { method: "PUT", headers: { "x-fleet-self-token": self, "content-type": "application/json" }, body: "{\"title\": " });
      expect(kaputt.status).toBe(400);
      expect(String((await kaputt.json() as { error: string }).error)).toStartWith("the body is not JSON");
      const falsch = await srv.call("/api/self/seite", { method: "PUT", self, body: { ...SEITE, sections: [{ title: "x", projects: [{ name: "n", status: "runs" }] }] } });
      expect(falsch.status).toBe(400);
      expect(falsch.body).toMatchObject({ error: "sections[0].projects[0].state must be a non-empty string", kept: { rev: 1 } });
      const gelesen = await srv.call(`/api/seiten/${linie}`);
      expect(gelesen.body).toMatchObject({ rev: 1, refused: { error: "sections[0].projects[0].state must be a non-empty string" } });
      expect(JSON.stringify(gelesen.body.page)).toContain("Projekt Ahorn");
      // the same good content again: the version stays and the note goes
      expect((await srv.call("/api/self/seite", { method: "PUT", self, body: SEITE })).body).toMatchObject({ existing: true, rev: 1 });
      expect((await srv.call(`/api/seiten/${linie}`)).body.refused).toBeUndefined();
      // removing a folder: gone from the list and from the key's address
      expect((await fetch(`${srv.url}/api/self/seite/dateien/viewer`, { method: "DELETE", headers: { "x-fleet-self-token": self } })).status).toBe(200);
      expect((await fetch(`${srv.url}${ziel}app.js`)).status).toBe(404);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);
});
