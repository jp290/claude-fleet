// WAS EIN KINDSITZ IM EIGENEN SETUP MITBEKOMMT (Richtung Schritt 3: was ein Sitz bekommt, ist das, was seine Arbeit braucht): ein Sitz, den ein
// Sitz über POST /api/self/seats/open außerhalb von Fleets Repo öffnet, startet sonst mit allen eingebauten Werkzeugen, Plugins und MCP-Servern
// seiner Person, rund 50 600 Tokens im ersten Aufruf. Darum legt die Tür, wo die Öffnerin nichts anderes nennt, den Schnitt der bauenden Sitze
// in die Felder, die die Zeile, die Fassung und die Antwort ohnehin lesen (Slot.tools, Slot.weglassen): die Werkzeugliste
// (.fleet/sitz-werkzeuge.json, `bau`), jedes eingeschaltete Plugin aus und kein MCP-Server. Was die Öffnerin nennt, gilt je Teil: `tools`
// für die Werkzeuge, `weglassen.plugins` für die Plugins, `weglassen.mcp` für die MCP-Server; eine leere Liste
// heißt „nichts davon weglassen“. Ein Sitz, den die Person öffnet, kommt hier nie vorbei. Rein: die Tür liest die Dateien.
import type { Weglassen } from "./weglassen";

export interface KindsitzSchnitt {
  /** was am Slot steht: die Wahl der Öffnerin, ergänzt um den Vorgabe-Schnitt der Teile, die sie nicht nennt */
  readonly weglassen: Weglassen | null; readonly tools: readonly string[] | null;
  /** ein Satz für die Antwort der Tür, was wegblieb und wie es zurückkommt; null = die Vorgabe nahm nichts weg */
  readonly satz: string | null;
}

/** `roh` ist `body.weglassen` und `rohTools` `body.tools` wie sie kamen (eine leere Liste ist eine Wahl), `weglassen`/`tools` die geprüfte Wahl,
 *  `bau` die Werkzeugliste der bauenden Sitze (null = keine lesbare Liste, dann bleiben die Werkzeuge), `plugins` die eingeschalteten Plugins. */
export function kindsitzSchnitt(o: { roh: unknown; rohTools: unknown; weglassen: Weglassen | null; tools: readonly string[] | null;
  bau: readonly string[] | null; plugins: readonly string[] }): KindsitzSchnitt {
  const genannt = (k: string): boolean => typeof o.roh === "object" && o.roh !== null && !Array.isArray(o.roh) && k in o.roh;
  const werkzeuge = o.rohTools === undefined || o.rohTools === null ? o.bau : null;
  const plugins = !genannt("plugins") && o.plugins.length ? [...o.plugins] : null;
  const mcp = !genannt("mcp");
  const weglassen: Weglassen = { ...o.weglassen, ...(plugins ? { plugins } : {}), ...(mcp ? { mcpServers: true as const } : {}) };
  const teile = [
    werkzeuge ? `every built-in tool but ${werkzeuge.join(", ")} (\`tools\` names the list)` : null,
    plugins ? `the plugins ${plugins.join(", ")} (\`weglassen.plugins: []\` keeps them)` : null,
    mcp ? `every MCP server but those of the packs you chose (\`weglassen.mcp: []\` keeps them; \`weglassen.selbstMcp: true\` adds Fleet's own self-doors server, \`fleet-self\` in the \`mcp\` list denies its tools)` : null,
  ].filter((t): t is string => t !== null);
  return { weglassen: Object.keys(weglassen).length ? weglassen : null, tools: werkzeuge ?? o.tools,
    satz: teile.length ? `Left out because you named nothing else for these parts: ${teile.join("; ")}.` : null };
}

/** Der gespeicherte Schnitt als Türwahl (die Wahlen eines Slots, die ein Agent oder ein Fenster an eine Tür zurückgibt): ohne `mcpServers`, das keine Tür nimmt. */
export function weglassenAlsWahl(w: Weglassen | null): Weglassen | null {
  if (!w?.mcpServers) return w;
  const { mcpServers: _m, ...rest } = w;
  return Object.keys(rest).length ? rest : null;
}
