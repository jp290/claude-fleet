import { resolve } from "node:path";
import { stateDirChoice } from "./state-rule";

// THIS PROCESS'S STATE FOLDER: the rule of server/state-rule.ts, applied once to this checkout when the first module that
// needs STATE_DIR imports this file (server.ts, server/audit-log.ts, server/state-env.ts). Whoever only asks the rule for
// some checkout imports server/state-rule.ts, so it fixes nothing here.

// this checkout: the folder server.ts lives in, as the same absolute string it always was
export const FLEET_CHECKOUT = resolve(import.meta.dir, "..");
export const STATE_DIR_CHOICE = stateDirChoice(FLEET_CHECKOUT);
export const STATE_DIR = STATE_DIR_CHOICE.dir;

// `bun server/state-dir.ts [checkout] [--why]`: the state folder of that checkout (default: this one), one line; with
// --why a second word says which rule chose it (env | copy | checkout | outside).
if (import.meta.main) {
  const args = process.argv.slice(2);
  const target = args.find((a) => !a.startsWith("--"));
  const choice = target ? stateDirChoice(resolve(target)) : STATE_DIR_CHOICE;
  process.stdout.write(args.includes("--why") ? `${choice.dir}\t${choice.why}\n` : `${choice.dir}\n`);
}
