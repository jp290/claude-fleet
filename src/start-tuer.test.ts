// A BRANCH START CARRIES THE HASH ITS PREVIEW SHOWED (Schritt 3, the branch door's shown hash). Who meets it: the person who reads a hash in the
// window before a branch session starts; the branch door holds that start and refuses another (409 staleHash), as the open door does. The
// window's client (src/start-tuer.ts#oeffneBranch) sends it, and on a refusal keeps the branch it made, so Start opens only its session.
import { describe, expect, mock, test } from "bun:test";

const calls: { url: string; body: Record<string, unknown> }[] = [];
let openAnswer: { status: number; body: Record<string, unknown> } = { status: 200, body: { slot: 4 } };
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
mock.module("./client", () => ({
  api: async () => json(200, {}),
  post: async (url: string, body: Record<string, unknown>) => {
    calls.push({ url, body });
    if (url === "/api/branches") return json(200, { branch: "branch/probe" });
    return json(openAnswer.status, openAnswer.body);
  },
  revealStartedSlot: async () => true,
}));
const { gemachterBranch, starte } = await import("./start-tuer");
const HASH = "a".repeat(64), JETZT = "b".repeat(64);

describe("die Branch-Tür des Fensters", () => {
  test("der Start trägt den gezeigten Hash an POST /api/branches/open", async () => {
    calls.length = 0; openAnswer = { status: 200, body: { slot: 4 } };
    const r = await starte({ tuer: "branch", repo: "/r", name: "Probe", punkte: [], ziel: "", dreier: {}, fassung: HASH });
    expect(r).toEqual({ ok: true, slot: 4 });
    expect(calls.map((c) => [c.url, c.body.fassung ?? null])).toEqual([["/api/branches", null], ["/api/branches/open", HASH]]);
  });

  test("ein bewegter Start: nichts läuft, der Branch steht (gemacht), das Fenster liest neu (bewegt); der nächste Start öffnet nur die Session", async () => {
    calls.length = 0; openAnswer = { status: 409, body: { error: "the Fassung moved", staleHash: HASH, fassungsHash: JETZT } };
    const r = await starte({ tuer: "branch", repo: "/r", name: "Probe", punkte: [], ziel: "", dreier: {}, fassung: HASH });
    expect(r.ok).toBe(false);
    expect(r.ok ? null : { gemacht: r.gemacht, bewegt: r.bewegt }).toEqual({ gemacht: "branch/probe", bewegt: openAnswer.body });
    calls.length = 0; openAnswer = { status: 200, body: { slot: 5 } };
    const again = await starte({ tuer: "branch", repo: "/r", name: "Probe", punkte: [], ziel: "", dreier: {}, fassung: JETZT, gemacht: "branch/probe" });
    expect(again).toEqual({ ok: true, slot: 5 });
    expect(calls.map((c) => [c.url, c.body.branch, c.body.fassung])).toEqual([["/api/branches/open", "branch/probe", JETZT]]);
  });

  test("der gemachte Branch gilt nur im Ordner, in dem er gemacht wurde, und unter seinem Namen (Prüfer 3b, D4)", () => {
    const g = { repo: "/a", name: "Probe", branch: "branch/probe" };
    expect([gemachterBranch(g, "/a", "Probe"), gemachterBranch(g, "/b", "Probe"), gemachterBranch(g, "/a", "Andere"), gemachterBranch(null, "/a", "Probe")])
      .toEqual(["branch/probe", undefined, undefined, undefined]);
  });
});
