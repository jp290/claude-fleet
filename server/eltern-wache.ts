// Ein Kindprozess eines Tests lebt weiter, wenn sein Testlauf von außen getötet wird (Zeitgrenze, SIGKILL): dann läuft kein
// `cleanup`, und das Kind wird eine Waise unter init (systemd). Am 30.10. standen so 13 Nachbar-Server (server/nachbar.drive.ts) bis zu
// 20 h am Workhorse, ihr Zustandsordner längst gelöscht. Die Wache fragt in einem Takt, ob der Elternprozess noch lebt, und
// beendet das Kind, sobald er fehlt.

export function lebt(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

// `ende` ist für den Test; das Kind selbst endet mit Code 0, weil niemand mehr auf seinen Ausgang wartet
export function stirbMitEltern(eltern: number, taktMs = 1000, ende: () => void = () => process.exit(0)): () => void {
  const takt = setInterval(() => {
    if (lebt(eltern)) return;
    clearInterval(takt);
    ende();
  }, taktMs);
  // die Wache selbst hält keinen Prozess am Leben
  takt.unref?.();
  return () => clearInterval(takt);
}
