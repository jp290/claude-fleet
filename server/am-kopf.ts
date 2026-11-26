// WHAT A COMMIT HOLDS, READ ONCE (server.ts#showAtHead, #readRegisterPacks): a source's bytes at a commit sha never change,
// yet every start of a seat in another harness read a register's sources all again — on the Mac about 50 sources, each a
// `cat-file -s` and a `show`, twice over (the plan, then the texts), about 2 s per harness and so on every live start
// (Mängel 432). Kept per repo root, for ONE head per root, at most AM_KOPF_WURZELN roots and AM_KOPF_BYTES bytes in all: the key
// is the root plus the commit sha, never a branch name, and a new head clears that root's reads. A read that is no fact of the
// commit (git did not answer) is not kept: the next asks again. Its asker learns which it was (`fest`), so a memo built on it
// (server.ts#seatKnowledgeFor) need not keep a start that a failed read shaped.

const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
// a register's sources are about 640 KB at Fleet's head (one copy per path): 16 roots stay near 10 MB
export const AM_KOPF_WURZELN = 16;
// ...and a foreign register may name sources of up to 8 MiB each: past this sum a finished read is handed out but not kept. A read in
// flight is never dropped, so a start that asked for one gets it, and whatever is kept stays until its root's head moves
export const AM_KOPF_BYTES = 32 * 1024 * 1024;

// `bytes`: what keeping the value costs, counted against AM_KOPF_BYTES (none given: nothing)
export type AmKopfLesung<T> = { wert: T; fest: boolean; bytes?: number };

type Wurzel = { head: string; reads: Map<string, Promise<AmKopfLesung<unknown>>>; bytes: number };
const amKopf = new Map<string, Wurzel>();
let behalten = 0;
// off, every read goes to git and nothing is kept: the check that a start built from what is kept is the cold one byte for byte
let aus = false;
export function amKopfAus(an: boolean): void { aus = an; }

// `art` names the reading: with one reader per path (server.ts#blobAmKopf) the path itself
export function amKopfGelesen<T>(root: string, head: string, art: string, lies: () => Promise<AmKopfLesung<T>>): Promise<AmKopfLesung<T>> {
  if (aus || !SHA.test(head)) return lies();
  let r = amKopf.get(root);
  if (!r || r.head !== head) {
    // a root no seat reads any more (a removed worktree) would stay for good: past AM_KOPF_WURZELN roots all go, as projektPacksMemo does
    if (!r && amKopf.size >= AM_KOPF_WURZELN) { amKopf.clear(); behalten = 0; }
    if (r) behalten -= r.bytes;
    r = { head, reads: new Map(), bytes: 0 }; amKopf.set(root, r);
  }
  const wurzel = r, reads = r.reads;
  let reading = reads.get(art) as Promise<AmKopfLesung<T>> | undefined;
  if (!reading) {
    const neu = lies();
    reading = neu;
    reads.set(art, neu);
    const forget = () => { if (reads.get(art) === neu) reads.delete(art); };
    neu.then((x) => {
      if (!x.fest) return forget();
      // a root dropped while this was in flight (a new head, past AM_KOPF_WURZELN) keeps nothing, and counts nothing
      if (amKopf.get(root) !== wurzel) return;
      const bytes = x.bytes ?? 0;
      if (behalten + bytes > AM_KOPF_BYTES) return forget();
      wurzel.bytes += bytes; behalten += bytes;
    }, forget);
  }
  return reading;
}

// what is kept, for a reader that checks the rules above (one head per root, the byte bound)
export function amKopfStand(): { root: string; head: string; reads: number; bytes: number }[] {
  return [...amKopf].map(([root, r]) => ({ root, head: r.head, reads: r.reads.size, bytes: r.bytes }));
}

export function amKopfLeeren(): void { amKopf.clear(); behalten = 0; }
