// What the window „New session“ takes from the board (globalThis.k15Haupt, src/k15-lader.ts), as the unit tests stub it: every key
// k15-haupt.ts destructures at load, none of them used unless a test calls the window's own drawing. One stub for all test files,
// because bun runs them in one process and k15-haupt is cached with the first stub it saw.
// `api` answers through a holder the tests can swap: k15-haupt destructured the function itself, so reassigning the stub's key
// would not reach the window's modules (and an import binding may not be assigned at all).
export const apiHalter: { antwort: (...a: unknown[]) => Promise<unknown> } = { antwort: () => Promise.resolve(null) };
export const k15HauptStub = {
  el: (tag: string, cls?: string) => ({ tag, cls }) as never,
  api: (...a: unknown[]) => apiHalter.antwort(...a),
  baseName: (p: string) => p.split("/").pop() ?? p,
  agoDe: () => "",
  copyText: () => undefined,
  flotte: () => [],
  bausteinName: () => "",
  validAnswer: () => true,
  OMIT_SAY: [] as string[],
  PACK_WORDS: [] as string[],
  partFixed: () => null,
  starte: () => Promise.resolve(null),
  liesPrograms: () => Promise.resolve(null),
  liesAndere: () => Promise.resolve(null),
  waehlbar: () => true,
  progSagt: () => "",
  zeigeSlot: () => undefined,
  meldung: () => undefined,
};
export const setzeStub = (): void => { (globalThis as unknown as { k15Haupt: unknown }).k15Haupt = k15HauptStub; };
