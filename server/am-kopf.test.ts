// server/am-kopf.ts: what a commit holds, read once per repo root and commit sha, one head per root.
import { beforeEach, expect, test } from "bun:test";
import { AM_KOPF_BYTES, AM_KOPF_WURZELN, amKopfGelesen as gelesenGanz, amKopfLeeren, amKopfStand, type AmKopfLesung } from "./am-kopf";

const A = "a".repeat(40), B = "b".repeat(40);
let reads: string[] = [];
const lies = (root: string, head: string, art: string, fest = true, bytes?: number) => () => { reads.push(`${root}|${head}|${art}`);
  return Promise.resolve({ wert: `${art}@${head.slice(0, 1)}`, fest, ...(bytes === undefined ? {} : { bytes }) }); };
const amKopfGelesen = <T>(root: string, head: string, art: string, l: () => Promise<AmKopfLesung<T>>) => gelesenGanz(root, head, art, l).then((r) => r.wert);
beforeEach(() => { amKopfLeeren(); reads = []; });

test("the same reading at the same root and commit is read once, and the second asker gets the same value", async () => {
  expect(await amKopfGelesen("/r", A, "p", lies("/r", A, "p"))).toBe("p@a");
  expect(await amKopfGelesen("/r", A, "p", lies("/r", A, "p"))).toBe("p@a");
  expect(reads).toEqual([`/r|${A}|p`]);
});

test("two askers at once share one read", async () => {
  const [x, y] = await Promise.all([amKopfGelesen("/r", A, "p", lies("/r", A, "p")), amKopfGelesen("/r", A, "p", lies("/r", A, "p"))]);
  expect([x, y]).toEqual(["p@a", "p@a"]);
  expect(reads.length).toBe(1);
});

test("a new head clears its root's reads, and each root keeps only one head", async () => {
  await amKopfGelesen("/r", A, "p", lies("/r", A, "p"));
  await amKopfGelesen("/s", A, "p", lies("/s", A, "p"));
  expect(await amKopfGelesen("/r", B, "p", lies("/r", B, "p"))).toBe("p@b");
  expect(await amKopfGelesen("/r", A, "p", lies("/r", A, "p"))).toBe("p@a");
  expect(reads).toEqual([`/r|${A}|p`, `/s|${A}|p`, `/r|${B}|p`, `/r|${A}|p`]);
  expect(amKopfStand()).toEqual([{ root: "/r", head: A, reads: 1, bytes: 0 }, { root: "/s", head: A, reads: 1, bytes: 0 }]);
});

test("a head that is no commit sha (a branch name, HEAD) is read every time and never kept", async () => {
  for (const head of ["main", "HEAD", "main", "HEAD"]) await amKopfGelesen("/r", head, "p", lies("/r", head, "p"));
  expect(reads.length).toBe(4);
  expect(amKopfStand()).toEqual([]);
});

test("a read that is no fact of the commit is asked again, and so is one that threw", async () => {
  await amKopfGelesen("/r", A, "weg", lies("/r", A, "weg", false));
  await Bun.sleep(0);
  await amKopfGelesen("/r", A, "weg", lies("/r", A, "weg", false));
  let throws = 0;
  const wirft = () => { throws++; return Promise.reject(new Error("git gone")); };
  await expect(amKopfGelesen("/r", A, "kaputt", wirft)).rejects.toThrow("git gone");
  await Bun.sleep(0);
  await expect(amKopfGelesen("/r", A, "kaputt", wirft)).rejects.toThrow("git gone");
  expect(reads).toEqual([`/r|${A}|weg`, `/r|${A}|weg`]);
  expect(throws).toBe(2);
});

test("past AM_KOPF_WURZELN roots the reads all go, so a removed worktree's never stay for good", async () => {
  for (let i = 0; i < AM_KOPF_WURZELN; i++) await amKopfGelesen(`/wt-${i}`, A, "p", lies(`/wt-${i}`, A, "p"));
  expect(amKopfStand().length).toBe(AM_KOPF_WURZELN);
  await amKopfGelesen("/wt-0", B, "p", lies("/wt-0", B, "p")); // a known root at a new head is no new root
  expect(amKopfStand().length).toBe(AM_KOPF_WURZELN);
  await amKopfGelesen("/neu", A, "p", lies("/neu", A, "p"));
  expect(amKopfStand()).toEqual([{ root: "/neu", head: A, reads: 1, bytes: 0 }]);
});

test("past AM_KOPF_BYTES a finished read is handed out but not kept, and what is kept stays", async () => {
  const gross = AM_KOPF_BYTES / 2 + 1;
  expect(await amKopfGelesen("/r", A, "eins", lies("/r", A, "eins", true, gross))).toBe("eins@a");
  expect(await amKopfGelesen("/r", A, "zwei", lies("/r", A, "zwei", true, gross))).toBe("zwei@a");
  await amKopfGelesen("/r", A, "eins", lies("/r", A, "eins", true, gross));
  await amKopfGelesen("/r", A, "zwei", lies("/r", A, "zwei", true, gross));
  expect(reads).toEqual([`/r|${A}|eins`, `/r|${A}|zwei`, `/r|${A}|zwei`]);
  expect(amKopfStand()).toEqual([{ root: "/r", head: A, reads: 1, bytes: gross }]);
  // a new head gives the root's bytes back
  await amKopfGelesen("/r", B, "zwei", lies("/r", B, "zwei", true, gross));
  expect(amKopfStand()).toEqual([{ root: "/r", head: B, reads: 1, bytes: gross }]);
});

test("a read in flight is never dropped: its askers all get it, also past the byte bound", async () => {
  let auf!: (x: AmKopfLesung<string>) => void;
  const offen = new Promise<AmKopfLesung<string>>((r) => { auf = r; });
  const x = gelesenGanz("/r", A, "p", () => offen);
  const y = gelesenGanz("/r", A, "p", lies("/r", A, "p"));
  auf({ wert: "p@a", fest: true, bytes: AM_KOPF_BYTES + 1 });
  expect([await x, await y].map((r) => r.wert)).toEqual(["p@a", "p@a"]);
  expect(reads).toEqual([]);
  expect(amKopfStand()).toEqual([{ root: "/r", head: A, reads: 0, bytes: 0 }]);
});

test("one who joins a read that failed learns it failed, so it need not keep what it built from it", async () => {
  let auf!: (x: AmKopfLesung<string>) => void;
  const x = gelesenGanz("/r", A, "p", () => new Promise<AmKopfLesung<string>>((r) => { auf = r; }));
  const y = gelesenGanz("/r", A, "p", lies("/r", A, "p"));
  auf({ wert: "nichts", fest: false });
  expect([await x, await y]).toEqual([{ wert: "nichts", fest: false }, { wert: "nichts", fest: false }]);
});
