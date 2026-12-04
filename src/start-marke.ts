// WHERE A NEWCOMER STARTS (the Super FleetBot is no longer the place to begin): of the ready rows in the start window's menu,
// Claude Code's slim start alone carries „Start here“ — whatever a template's mark says, so an older template list can't put it twice.
export const START_HIER = "Start here";
export const mitStartHier = <Z extends { key: string; her: string }>(zeilen: readonly Z[]): Z[] =>
  zeilen.map((z) => z.key === "repo" ? { ...z, her: START_HIER } : z.her === START_HIER ? { ...z, her: "" } : z);
