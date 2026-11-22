// DIE POST, AUF DIE EINE ÜBERGABE ZEIGT, ÜBERLEBT DEN DECKEL (Richtung „Harden the foundation“, Schritt 2; Mangel 329). Fleet hält höchstens
// 200 Nachrichten (server/types.ts#MESSAGES_MAX) und verdrängt zuerst Gelesenes. Die Nachfolgerin eines Prüfsitzes fand am 7.11. die Nachricht
// ihres Auftrags, die ihr Brief nannte, nicht mehr an der Tür: sie war gelesen und darum die erste, die ging. Hier auf einem echten Testserver,
// jede Post durch die Selbst-Tür: bei 199 Nachrichten verdrängt der Ring nichts, bei 201 eine, und die genannte Nachricht steht beide Male ganz an
// der Tür der Nachfolgerin. Dazu über Harnesse (Claude → pi → Claude): der Brief trägt die Übergabe und die genannte Post, nichts vom Gespräch.
import { afterAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchTestkit, LIFE_DEADLINE_MS, persisted } from "./branches-testkit";
import { piSessionSlug } from "./pi-zai-fence";
import { SUCCESSION_GRENZ_ZEILE } from "./brief-platz";
import { harnessOffReason } from "../model-register";

const { BIN, PROJECTS, KIT_HOME, fixture, serve, cleanup } = branchTestkit();
const SITZ_ORDNER: string[] = [];
afterAll(() => { for (const d of SITZ_ORDNER) rmSync(d, { recursive: true, force: true }); cleanup(); });
// wie server/uebergabe-brief.test.ts: der Ersatz-claude wartet unter einem Namen, den Fleets Lebensprobe für einen Agenten hält
symlinkSync("/bin/sleep", join(BIN, "claude-wartet"));
writeFileSync(join(BIN, "claude"), `#!/bin/sh\necho bereit\nexec "${join(BIN, "claude-wartet")}" 600\n`, { mode: 0o755 });
// ein Ersatz-pi, wie server/nachfolge-tuer.test.ts: die Pane startet nie einen echten Agenten
symlinkSync("/bin/bash", join(BIN, "pi-bash"));
writeFileSync(join(BIN, "pi"), `#!${join(BIN, "pi-bash")}\nwhile :; do sleep 1; done\n`, { mode: 0o755 });
// Ersatz-agy und Ersatz-codex für die Daheim-Seite bzw. die mit FLEET_HARNESS_RESUME zugelassene Nachfolgerin
symlinkSync("/bin/bash", join(BIN, "agy-bash"));
// on the Mac Fleet ties an agy seat to its conversation through the LIVE agy holding presence/<id>.lock open (lsof): the stand-in
// holds the lock of the fixture's one conversation as soon as the test has written its state, as the real agy does
// (its sleep runs with fd 9 closed: a child inheriting it would be a second holder, and Fleet binds only on exactly one)
writeFileSync(join(BIN, "agy"), `#!${join(BIN, "agy-bash")}\nP="$HOME/.gemini/antigravity-cli/presence"\n`
  + `while :; do if [ -z "$h" ] && [ -d "$P" ]; then exec 9>>"$P/5e8f1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b.lock"; h=1; fi; sleep 1 9>&-; done\n`, { mode: 0o755 });
// Fleet asks lsof for that holder (server/agy-gespraech.ts#lsofHalter) by name; macOS keeps it in /usr/sbin, which the kit's PATH
// (BIN, git's and tmux's folders, /usr/bin, /bin) does not name, so the kit's BIN carries a link to the real one
if (process.platform === "darwin") symlinkSync("/usr/sbin/lsof", join(BIN, "lsof"));
writeFileSync(join(BIN, "codex"),"#!/bin/sh\nwhile :; do sleep 1; done\n", { mode: 0o755 });

const FAST = { FLEET_MIGRATE_PCT: "35", FLEET_INBOX_NUDGE_MS: "1000", FLEET_POSTFACH_FENSTER_SEC: "0", FLEET_POSTFACH_MS: "250" };
type Server = Awaited<ReturnType<typeof serve>>;
type Fix = ReturnType<typeof fixture>;
type Row = { cwd?: string; sessionId?: string; selfToken?: string; openedAt?: number; harness?: string | null };
async function warte<T>(lies: () => T | null | undefined | Promise<T | null | undefined>, ms = 12_000): Promise<T | null> {
  for (const bis = Date.now() + ms; Date.now() < bis; await Bun.sleep(100)) { const v = await lies(); if (v) return v; }
  return (await lies()) ?? null;
}
const slotRow = (f: Fix, slot: number) => ((persisted(f).slots ?? {}) as Record<string, Row>)[String(slot)];
async function sitz(srv: Server, f: Fix, slot: number, name: string) {
  const cwd = join(import.meta.dir, "..", `.uebergabe-deckel-${process.pid}-${SITZ_ORDNER.length}-${name}`);
  mkdirSync(cwd, { recursive: true });
  SITZ_ORDNER.push(cwd);
  expect((await srv.call(`/api/slots/${slot}/open`, { body: { cwd, label: name } })).status).toBe(200);
  const row = await warte(() => {
    const r = slotRow(f, slot);
    return r?.cwd === cwd && r.sessionId && r.selfToken ? { slot, cwd, token: r.selfToken, openedAt: r.openedAt!, sessionId: r.sessionId } : null;
  });
  if (!row) throw new Error(`Sitz ${name} hat keinen Self-Token`);
  return row;
}
const S = (n: number) => ({ kind: "session", slot: n });
const post = (srv: Server, token: string, to: unknown, key: string, text: string) =>
  srv.call("/api/self/messages", { self: token, body: { to, payload: { kind: "text", text }, idempotencyKey: key } });
const ring = (f: Fix) => (persisted(f).messages ?? { entries: [], dropped: 0 }) as { entries: { id: string }[]; dropped: number };
// so viele Nachrichten hat Fleet seit dem Beginn des Records gehalten: was im Ring steht und was ihn verlassen hat
const gesamt = (f: Fix) => ring(f).entries.length + ring(f).dropped;
// Füllpost von B an C, bis Fleet genau `bis` Nachrichten gehalten hat (Fleets eigene Notizen zählen mit, darum gezählt, nicht gerechnet)
async function fuelle(srv: Server, f: Fix, b: { token: string }, bis: number, tag: string) {
  for (let i = 0; gesamt(f) < bis; i++)
    expect((await post(srv, b.token, S(3), `fuell-${tag}-${i}`, `Füllpost ${tag} ${i}`)).status).toBe(200);
  expect(gesamt(f)).toBe(bis);
}
// der Text der Nachricht, die die Übergabe nennt: lang, mit Umlauten, damit „ganz“ etwas heißt
const AUFTRAG = (tag: string) => `AUFTRAG-${tag} prüfe den Deckel. ${"Größe öffnen, Übergabe lesen; ".repeat(100)}ENDE-${tag}`;
// was die Nachfolgerin an ihrer Tür zu dieser Kennung findet
async function anDerTuer(srv: Server, token: string, id: string): Promise<string | null> {
  const r = await srv.call("/api/self/messages", { self: token });
  const e = ((r.body.entries ?? []) as { id: string; payload: { kind: string; text?: string } }[]).find((x) => x.id === id);
  return e?.payload.text ?? null;
}
// der Brief, wie ihn die Nachfolgerin bekam: aus einer Schuld (der Ersatz-Agent zeigt kein Bereit-Zeichen) oder aus dem Verlauf der Pane
async function briefVon(srv: Server, slot: number, debt: string | undefined): Promise<string> {
  if (debt) {
    const d = await srv.call("/api/succession-debts");
    return ((d.body.debts ?? []) as { id: string; brief?: string }[]).find((x) => x.id === debt)?.brief ?? "";
  }
  const h = await srv.call(`/api/slots/${slot}/history`);
  return ((h.body.history ?? []) as { text: string }[]).at(-1)?.text ?? "";
}
async function neuesToken(f: Fix, slot: number, alt: string): Promise<string> {
  const t = await warte(() => { const x = slotRow(f, slot)?.selfToken; return x && x !== alt ? x : null; }, 20_000);
  if (!t) throw new Error(`Slot ${slot} hat keine Nachfolgerin`);
  return t;
}
// Claude Codes Gespräch eines Sitzes, mit einem Satz, der nur dort steht: nach der stehenden Übergabe, damit der Transkript-Rest ihn läse
function gespraech(cwd: string, sessionId: string, geheim: string): void {
  const dir = join(PROJECTS, cwd.replace(/[^a-zA-Z0-9]/g, "-"));
  mkdirSync(dir, { recursive: true });
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();
  writeFileSync(join(dir, `${sessionId}.jsonl`), [
    { type: "user", timestamp: at(0), message: { role: "user", content: `Bitte prüfe ${geheim} im Vertrag.` } },
    { type: "assistant", timestamp: at(1), message: { model: "claude-opus-5-5", content: [{ type: "text", text: `Gelesen: ${geheim} steht in Abschnitt 4.` }] } },
  ].map((z) => JSON.stringify(z)).join("\n") + "\n");
}

describe("die Post, die eine Übergabe nennt, steht ganz an der Tür der Nachfolgerin — bei 199 und bei 201 Nachrichten", () => {
  for (const bis of [199, 201]) {
    test(`${bis} Nachrichten: die gelesene Auftrags-Post, die die stehende Übergabe nennt`, async () => {
      const f = fixture();
      const srv = await serve(f, FAST);
      try {
        const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
        await sitz(srv, f, 3, "c");
        const text = AUFTRAG(String(bis));
        const id = ((await post(srv, b.token, S(1), `auftrag-${bis}`, text)).body.message as { id: string }).id;
        expect((await srv.call(`/api/self/messages/${id}/read`, { self: a.token, body: {} })).status).toBe(200);
        expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: `Auftrag ${id} ist offen: Deckel prüfen.` } })).status).toBe(200);
        await fuelle(srv, f, b, bis, String(bis));
        if (bis > 200) expect(ring(f).dropped).toBeGreaterThan(0); // der Deckel hat wirklich gegriffen
        const n = await srv.call("/api/self/succeed", { self: a.token, body: {} });
        expect(n.status === 200 || (n.status === 500 && !!n.body.debt)).toBe(true);
        const brief = await briefVon(srv, 1, n.body.debt as string | undefined);
        expect(brief).toContain(`- ${id} `);
        expect(await anDerTuer(srv, await neuesToken(f, 1, a.token), id)).toBe(text);
      } finally { await srv.stop(); }
    }, LIFE_DEADLINE_MS * 4);
  }

  // Mangel 221: ein Sitz kürzt die Kennung ab; die Übergabe nennt nur ihre ersten 8 Zeichen
  test("201 Nachrichten, die stehende Übergabe nennt nur die ersten 8 Zeichen: Zeile mit der ganzen Kennung im Brief, die Post ganz an der Tür", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      await sitz(srv, f, 3, "c");
      const text = AUFTRAG("kurz");
      const id = ((await post(srv, b.token, S(1), "auftrag-kurz", text)).body.message as { id: string }).id;
      expect((await srv.call(`/api/self/messages/${id}/read`, { self: a.token, body: {} })).status).toBe(200);
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: `Post ${id.slice(0, 8)} ist offen: Deckel prüfen.` } })).status).toBe(200);
      await fuelle(srv, f, b, 201, "kurz");
      expect(ring(f).dropped).toBeGreaterThan(0);
      const n = await srv.call("/api/self/succeed", { self: a.token, body: {} });
      expect(n.status === 200 || (n.status === 500 && !!n.body.debt)).toBe(true);
      expect(await briefVon(srv, 1, n.body.debt as string | undefined)).toContain(`- ${id} `);
      expect(await anDerTuer(srv, await neuesToken(f, 1, a.token), id)).toBe(text);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  test("201 Nachrichten nach der Nachfolge: die Post, die der Brief nannte, bleibt der Nachfolgerin ganz", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      await sitz(srv, f, 3, "c");
      const text = AUFTRAG("nach");
      const id = ((await post(srv, b.token, S(1), "auftrag-nach", text)).body.message as { id: string }).id;
      expect((await srv.call(`/api/self/messages/${id}/read`, { self: a.token, body: {} })).status).toBe(200);
      // die Übergabe im Körper der Nachfolge, keine stehende: nur der Brief nennt die Kennung
      const n = await srv.call("/api/self/succeed", { self: a.token, body: { intent: `Auftrag ${id} ist offen.` } });
      expect(n.status === 200 || (n.status === 500 && !!n.body.debt)).toBe(true);
      expect(await briefVon(srv, 1, n.body.debt as string | undefined)).toContain(`- ${id} `);
      const tok2 = await neuesToken(f, 1, a.token);
      await fuelle(srv, f, b, gesamt(f) + 201, "nach");
      expect(await anDerTuer(srv, tok2, id)).toBe(text);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  test("ein Neustart zwischen Nachfolge und Füllpost: Fleet hält die genannte Post weiter", async () => {
    const f = fixture();
    let srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      await sitz(srv, f, 3, "c");
      const text = AUFTRAG("neustart");
      const id = ((await post(srv, b.token, S(1), "auftrag-neustart", text)).body.message as { id: string }).id;
      expect((await srv.call(`/api/self/messages/${id}/read`, { self: a.token, body: {} })).status).toBe(200);
      const n = await srv.call("/api/self/succeed", { self: a.token, body: { intent: `Auftrag ${id} ist offen.` } });
      expect(n.status === 200 || (n.status === 500 && !!n.body.debt)).toBe(true);
      const tok2 = await neuesToken(f, 1, a.token);
      await srv.stop();
      srv = await serve(f, FAST);
      expect(await warte(async () => (await srv.call("/api/self", { self: tok2 })).status === 200 || null)).toBe(true);
      await fuelle(srv, f, b, gesamt(f) + 201, "neustart");
      expect(await anDerTuer(srv, tok2, id)).toBe(text);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  // Prüfer pruef-2 F1: zwischen dem Kill und dem Open steht keine Besetzung auf dem Platz, die die Post hält. Post, die genau dann kommt,
  // verdrängte die genannte Nachricht, und kein Zähler sagte es. Hier läuft die Flut, solange die Nachfolge läuft, durch beide Türen.
  for (const [tuer, gelesen] of [["self", true], ["owner", true], ["owner", false]] as const) {
    test(`Post während der Nachfolge (${tuer === "self" ? "Selbst-Tür" : "Owner-Tür"}, ${gelesen ? "gelesen" : "ungelesen"}): die genannte Nachricht bleibt ganz an der Tür`, async () => {
      const f = fixture();
      const srv = await serve(f, FAST);
      try {
        const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
        await sitz(srv, f, 3, "c");
        const text = AUFTRAG(`waehrend-${tuer}-${gelesen}`);
        const id = ((await post(srv, b.token, S(1), "auftrag-waehrend", text)).body.message as { id: string }).id;
        if (gelesen) expect((await srv.call(`/api/self/messages/${id}/read`, { self: a.token, body: {} })).status).toBe(200);
        expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: `Auftrag ${id} ist offen.` } })).status).toBe(200);
        await fuelle(srv, f, b, 200, "waehrend");
        const vorher = ring(f).dropped;
        let fertig = false;
        const flut = (async () => { for (let i = 0; !fertig; i++) await post(srv, b.token, S(3), `flut-${i}`, `Flut ${i}`); })();
        const n = tuer === "owner"
          ? await srv.call("/api/slots/1/succeed", { body: { expectedOpenedAt: a.openedAt, harness: "claude", model: null, effort: null } })
          : await srv.call("/api/self/succeed", { self: a.token, body: {} });
        fertig = true;
        await flut;
        expect(n.status === 200 || (n.status === 500 && !!n.body.debt)).toBe(true);
        expect(ring(f).dropped - vorher).toBeGreaterThan(10); // die Flut hat den Ring während der Nachfolge wirklich gekürzt
        expect(await briefVon(srv, 1, n.body.debt as string | undefined)).toContain(`- ${id} `);
        expect(await anDerTuer(srv, await neuesToken(f, 1, a.token), id)).toBe(text);
      } finally { await srv.stop(); }
    }, LIFE_DEADLINE_MS * 4);
  }
});

describe("über Harnesse: Claude → pi → Claude trägt die Übergabe und die genannte Post, nichts vom Gespräch", () => {
  test("Gegenprobe Claude → Claude: derselbe Aufbau trägt den Satz aus dem Gespräch im Brief (der Test kann ihn sehen)", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a");
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: "Weiter am Vertrag." } })).status).toBe(200);
      gespraech(a.cwd, a.sessionId, "GESPRAECH-GEGENPROBE-7731");
      const n = await srv.call("/api/slots/1/succeed", { body: { expectedOpenedAt: a.openedAt, harness: "claude", model: null, effort: null } });
      expect(n.status === 200 || (n.status === 500 && !!n.body.debt)).toBe(true);
      expect(await briefVon(srv, 1, n.body.debt as string | undefined)).toContain("GESPRAECH-GEGENPROBE-7731");
      // ...und ihre Claude-Nachfolgerin liest die Kennung des Gesprächs ihrer Vorgängerin in ihrem Satz der Linie
      const tok = await neuesToken(f, 1, a.token);
      const linie = (await srv.call("/api/self", { self: tok })).body.lineage as { record: { from: { sessionId: string | null } } };
      expect(linie.record.from.sessionId).toBe(a.sessionId);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 4);

  // Fleets Nachfolge in der Ruhe übergibt auch einen Sitz, der keine Übergabe schrieb: dann liest die Owner-Tür den Rest des Gesprächs. An
  // einen Sitz eines anderen Anbieters geht davon nichts (Richtung Schritt 2); die Gegenprobe Claude → Claude zeigt, dass der Test ihn sähe.
  for (const ziel of ["claude", "pi"] as const)
    test(`ohne stehende Übergabe, Owner-Tür Claude → ${ziel}: ${ziel === "pi" ? "der Brief trägt nichts vom Gespräch" : "der Brief trägt den Rest des Gesprächs"}`, async () => {
      const f = fixture();
      const srv = await serve(f, FAST);
      try {
        const a = await sitz(srv, f, 1, `ohne-${ziel}`);
        const geheim = `GESPRAECH-OHNE-UEBERGABE-${ziel}-5521`;
        gespraech(a.cwd, a.sessionId, geheim);
        const n = await srv.call("/api/slots/1/succeed", { body: { expectedOpenedAt: a.openedAt, harness: ziel, model: ziel === "pi" ? "glm-5.3" : null, effort: null } });
        expect(n.status === 200 || (n.status === 500 && !!n.body.debt)).toBe(true);
        const brief = await briefVon(srv, 1, n.body.debt as string | undefined);
        if (ziel === "pi") {
          expect(brief).not.toContain(geheim);
          expect(brief).not.toContain(a.sessionId);
          expect(brief).not.toMatch(/\.claude\/projects|\.jsonl/);
        } else expect(brief).toContain(geheim);
      } finally { await srv.stop(); }
    }, LIFE_DEADLINE_MS * 4);
  test("Claude → pi und zurück, je mit 201 Nachrichten: die genannte Post ganz an jeder Tür, nichts vom Claude-Gespräch im Brief", async () => {
    const f = fixture();
    const srv = await serve(f, FAST);
    try {
      const a = await sitz(srv, f, 1, "a"), b = await sitz(srv, f, 2, "b");
      await sitz(srv, f, 3, "c");
      const geheim = "GESPRAECH-NUR-BEI-CLAUDE-4471";
      const text1 = AUFTRAG("pi");
      const id1 = ((await post(srv, b.token, S(1), "auftrag-pi", text1)).body.message as { id: string }).id;
      expect((await srv.call(`/api/self/messages/${id1}/read`, { self: a.token, body: {} })).status).toBe(200);
      expect((await srv.call("/api/self/handover", { self: a.token, body: { intent: `Auftrag ${id1} ist offen: Deckel prüfen.` } })).status).toBe(200);
      gespraech(a.cwd, a.sessionId, geheim);
      // Claude → pi über die Tür des Owners (die Selbst-Tür wechselt den Harness nicht)
      const n1 = await srv.call("/api/slots/1/succeed", { body: { expectedOpenedAt: a.openedAt, harness: "pi", model: "glm-5.3", effort: null } });
      expect(n1.status === 200 || (n1.status === 500 && !!n1.body.debt)).toBe(true);
      const brief1 = await briefVon(srv, 1, n1.body.debt as string | undefined);
      expect(brief1).toContain(`Auftrag ${id1} ist offen`);
      expect(brief1).toContain(`- ${id1} `);
      expect(brief1).not.toContain(geheim);
      expect(brief1).not.toContain(a.sessionId); // kein Pfad ins Gespräch
      const pi = await neuesToken(f, 1, a.token);
      expect(slotRow(f, 1)?.harness).toBe("pi");
      expect((await srv.call("/api/self/vorgaengerin", { self: pi })).status).toBe(409);
      // Prüfer pruef-2 F3: auch GET /api/self nennt die Kennung des Claude-Gesprächs nicht (sie ist der Name seiner Datei)
      const ich = JSON.stringify((await srv.call("/api/self", { self: pi })).body);
      expect(ich).not.toContain(a.sessionId);
      expect(ich).toContain(`Auftrag ${id1} ist offen`); // der Satz der Linie selbst steht da
      await fuelle(srv, f, b, gesamt(f) + 201, "pi");
      expect(await anDerTuer(srv, pi, id1)).toBe(text1);

      // pi → Claude: die pi-Nachfolgerin nennt den Auftrag in ihrer eigenen Übergabe (an einen pi-Sitz schreibt kein Claude-Sitz, Regel claude-paar)
      expect((await srv.call("/api/self/handover", { self: pi, body: { intent: `Auftrag ${id1} ist weiter offen.` } })).status).toBe(200);
      const piOpenedAt = slotRow(f, 1)!.openedAt!;
      await fuelle(srv, f, b, gesamt(f) + 201, "zurueck");
      const n2 = await srv.call("/api/slots/1/succeed", { body: { expectedOpenedAt: piOpenedAt, harness: "claude", model: null, effort: null } });
      expect(n2.status === 200 || (n2.status === 500 && !!n2.body.debt)).toBe(true);
      const brief2 = await briefVon(srv, 1, n2.body.debt as string | undefined);
      expect(brief2).toContain(`Auftrag ${id1} ist weiter offen`);
      expect(brief2).toContain(`- ${id1} `);
      expect(brief2).not.toContain(geheim);
      const claude = await neuesToken(f, 1, pi);
      expect(slotRow(f, 1)?.harness ?? "claude").toBe("claude");
      expect(await anDerTuer(srv, claude, id1)).toBe(text1);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 6);
});

// FIX-AUFTRAG 1 — DIE DATENGRENZE KENNT GOOGLE: ein agy-Gespräch (daheim) reist an keine Nachfolgerin außerhalb von
// Anthropic und Google, an Claude aber doch — an der Owner-Tür, im gebauten Brief. Der agy-Sitz eines Fixtures trägt
// sein erfundenes Gespräch in seinem EIGENEN Zaun-Zustand (FLEET_AGY_AGENT_DIR des Fixtures): Index + Transkript
// gemäß _material/agy-format.md, KEINE echten agy-Dateien. Der Tick bindet die Gesprächs-id (tickAgyBind), sonst bliebe
// die Tür leer — der Test wartet auf die Bindung und belegt damit auch sie.
const AGY_ID = "5e8f1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b";
async function agySitz(srv: Server, f: Fix, slot: number, name: string) {
  const cwd = join(import.meta.dir, "..", `.uebergabe-deckel-${process.pid}-${SITZ_ORDNER.length}-${name}`);
  mkdirSync(cwd, { recursive: true });
  SITZ_ORDNER.push(cwd);
  // where Fleet reads it (server.ts#agyCliDir): the fence state on Linux, the kit's own HOME on the Mac (the person's ~/.gemini is never touched).
  // The Mac's is shared by every test of this file: the previous test's state goes BEFORE the pane starts, or the new stand-in
  // could take its lock in the old presence/ that this removal then deletes under it
  const cliDir = process.platform === "darwin" ? join(KIT_HOME, ".gemini", "antigravity-cli")
    : join(f.state, "agy-agent", "sessions", piSessionSlug(realpathSync(cwd)), ".gemini", "antigravity-cli");
  if (process.platform === "darwin") rmSync(cliDir, { recursive: true, force: true });
  expect((await srv.call(`/api/slots/${slot}/open`, { body: { cwd, label: name, harness: "agy" } })).status).toBe(200);
  mkdirSync(cliDir, { recursive: true });
  const db = new Database(join(cliDir, "conversation_summaries.db"));
  db.exec("CREATE TABLE conversation_summaries (conversation_id TEXT, workspace_uris TEXT, parent_conversation_id TEXT, last_modified_time TEXT, last_user_input_time TEXT)");
  const real = realpathSync(cwd);
  db.query("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?)")
    .run(AGY_ID, JSON.stringify([`file://${cwd}`, `file://${real}`]), "", "", "");
  db.close();
  const logs = join(cliDir, "brain", AGY_ID, ".system_generated", "logs");
  mkdirSync(logs, { recursive: true });
  const geheim = `AGY-GESPRAECH-${name}-6352`;
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();
  writeFileSync(join(logs, "transcript_full.jsonl"), [
    JSON.stringify({ type: "USER_INPUT", source: "USER_EXPLICIT", step_index: 1, created_at: at(-2000),
      content: `<USER_REQUEST>Bitte prüfe ${geheim} im Vertrag.</USER_REQUEST>` }),
    JSON.stringify({ type: "PLANNER_RESPONSE", source: "MODEL", step_index: 2, created_at: at(-1000),
      model: "gemini-4-neon-xhigh", input_tokens: 100, cache_read_tokens: 200, content: `Gelesen: ${geheim} steht in Abschnitt 4.` }),
  ].join("\n") + "\n");
  mkdirSync(join(cliDir, "presence"), { recursive: true }); // last: the stand-in agy now takes its lock
  const row = await warte(() => {
    const r = slotRow(f, slot);
    return r?.cwd === cwd && r.sessionId && r.selfToken ? { slot, cwd, token: r.selfToken, openedAt: r.openedAt!, sessionId: r.sessionId } : null;
  }, 40_000);
  if (!row) throw new Error(`agy-Sitz ${name} hat keine Gesprächs-Id gebunden (tickAgyBind)`);
  return { ...row, geheim };
}
const ZIEL_MODELL: Record<string, string | null> = { "pi-zai": "glm-5.3", "pi-deepseek": "deepseek-v4-pro", codex: "gpt-6.1-sol", claude: null };
describe("FIX-AUFTRAG 1: agy → fremd trägt nichts vom Gespräch, agy → Claude und Claude → agy tragen es", () => {
  for (const ziel of ["pi-zai", "pi-deepseek", "codex", "claude"] as const)
    test(`agy → ${ziel} an der Owner-Tür: ${ziel === "claude" ? "der Brief trägt den Rest des Gesprächs" : "der Brief trägt nichts davon und sagt die Grenze"}`, async () => {
      const f = fixture();
      const srv = await serve(f, { FLEET_AGY_AGENT_DIR: join(f.state, "agy-agent"),
        ...(ziel === "codex" ? { FLEET_HARNESS_RESUME: "codex" } : {}) });
      try {
        const a = await agySitz(srv, f, 1, `agy-${ziel}`);
        const n = await srv.call("/api/slots/1/succeed", { body: { expectedOpenedAt: a.openedAt, harness: ziel, model: ZIEL_MODELL[ziel]!, effort: null } });
        // a harness this machine never starts (the Mac: pi-deepseek, model-register.ts#harnessOffReason) is refused before any
        // brief is built: no successor, the agy seat stays, and nothing of its conversation went anywhere
        const aus = harnessOffReason(ziel, "", "");
        if (aus) {
          expect(n.status).toBe(409);
          expect(String(n.body.error)).toContain(aus);
          expect(slotRow(f, 1)?.openedAt).toBe(a.openedAt);
          expect(await briefVon(srv, 1, undefined)).not.toContain(a.geheim);
          return;
        }
        expect(n.status === 200 || (n.status === 500 && !!n.body.debt)).toBe(true);
        const brief = await briefVon(srv, 1, n.body.debt as string | undefined);
        if (ziel === "claude") {
          expect(brief).toContain(a.geheim);
          expect(brief).not.toContain(SUCCESSION_GRENZ_ZEILE);
        } else {
          expect(brief).not.toContain(a.geheim);
          expect(brief).not.toContain(a.sessionId); // die Gesprächs-Id ist der Name seiner Datei
          expect(brief).toContain(SUCCESSION_GRENZ_ZEILE);
        }
      } finally { await srv.stop(); }
    }, LIFE_DEADLINE_MS * 6);

  test("claude → agy an der Owner-Tür: der Brief trägt den Rest des Claude-Gesprächs", async () => {
    const f = fixture();
    const srv = await serve(f, { FLEET_AGY_AGENT_DIR: join(f.state, "agy-agent") });
    try {
      const a = await sitz(srv, f, 1, "claude-zu-agy");
      const geheim = "CLAUDE-GESPRAECH-ZU-AGY-8817";
      gespraech(a.cwd, a.sessionId, geheim);
      const n = await srv.call("/api/slots/1/succeed", { body: { expectedOpenedAt: a.openedAt, harness: "agy", model: null, effort: null } });
      expect(n.status === 200 || (n.status === 500 && !!n.body.debt)).toBe(true);
      expect(await briefVon(srv, 1, n.body.debt as string | undefined)).toContain(geheim);
    } finally { await srv.stop(); }
  }, LIFE_DEADLINE_MS * 6);
});
