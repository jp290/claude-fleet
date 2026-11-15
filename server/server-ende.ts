// DAS ENDE DES SERVERS AUF EIN SIGNAL (Mangel 379). Ein Deploy und ein Neustart des Watchdogs beenden srv mit `tmux kill-session`, also mit
// SIGHUP, ein Ctrl-C mit SIGINT. Bis hierher endete der Handler mit `process.exit(0)` gleich nach der Freigabe der Suite-Sperre, und was in
// der einen Schreibkette der Ereignisprotokolle (persist.ts) noch stand, ging verloren: die Audit-Zeilen der letzten Millisekunden vor jedem
// Neustart. Jetzt gibt der Handler zuerst die Maschine zurück (die Sperre, synchron, das Wichtigste), wartet dann höchstens ENDE_WARTEN_MS auf
// die Kette und endet. Ein zweites Signal während des Wartens beendet sofort: wer zweimal klopft, will das Ende jetzt. Vor dem Ende gibt er die Sperre noch
// einmal frei, falls ein Land sie in der Wartezeit wieder nahm.
// Die Handler ersetzen das voreingestellte Beenden, darum endet jeder Weg hier mit `beenden`: ein Server, der ein Signal überginge, wäre schlimmer.
import { binnenGrenze, eventsWritten } from "./persist";

// unter den 10 s, die watchdog.sh nach kill-session wartet, bevor es SIGKILL schickt
export const ENDE_WARTEN_MS = 2000;
export const ENDE_SIGNALE = ["SIGTERM", "SIGINT", "SIGHUP"] as const;

// endet dieser Prozess gerade auf ein Signal? Ein Merge-Check, dessen Kind mit dem Server stirbt (kill-session schickt SIGHUP an die ganze
// Prozessgruppe), lässt dann seine Laufmarke liegen: der nächste Start schreibt die Verlustzeile mit dem Grund seines Neustarts
let endetJetzt = false;
export const serverEndet = (): boolean => endetJetzt;

export function endeAufSignal(freigeben: () => void, beenden: (code: number) => void = (code) => process.exit(code),
  ms = ENDE_WARTEN_MS): void {
  const frei = (): void => { try { freigeben(); } catch { /* das Ende geht weiter, auch wenn die Freigabe scheitert */ } };
  const ende = (): void => {
    if (endetJetzt) { frei(); beenden(0); return; }
    endetJetzt = true;
    frei();
    // noch einmal frei vor dem Ende: in den bis zu ms Wartezeit kann ein Land die Sperre wieder genommen haben
    void binnenGrenze(eventsWritten(), ms).finally(() => { frei(); beenden(0); });
  };
  for (const sig of ENDE_SIGNALE) process.on(sig, ende);
}
