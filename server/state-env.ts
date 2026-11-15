import { FLEET_CHECKOUT, STATE_DIR } from "./state-dir";
import { loadStateEnv } from "./state-rule";

// THE BINDING IN THE STATE FOLDER, loaded at import: the first import of server.ts, so it is in the environment before any
// other module reads it (server/state-rule.ts#loadStateEnv says what it loads and what wins). A state folder that IS the
// checkout: Bun loaded its `.env` already as the working directory's.
if (STATE_DIR !== FLEET_CHECKOUT) loadStateEnv(STATE_DIR);
