import { describe, expect, test } from "bun:test";
import { START_HIER, mitStartHier } from "./start-marke";

describe("„Start here“ in the start window's menu", () => {
  test("exactly one row carries it, Claude Code's slim start, even when a template's mark still says it", () => {
    const zeilen = mitStartHier([
      { key: "repo", name: "Claude Code", her: "" },
      { key: "vorlage:standard-agent", name: "Standard agent", her: "ready-made" },
      { key: "vorlage:super-fleetbot", name: "Super FleetBot", her: START_HIER },
      { key: "vorlage:lead-with-builders", name: "Lead with builders", her: "Team" },
    ]);
    expect(zeilen.filter((z) => z.her === START_HIER).map((z) => z.name)).toEqual(["Claude Code"]);
    expect(zeilen.map((z) => z.her)).toEqual([START_HIER, "ready-made", "", "Team"]);
  });
  test("without the repo's agent no row carries it", () => {
    expect(mitStartHier([{ key: "vorlage:super-fleetbot", her: START_HIER }]).map((z) => z.her)).toEqual([""]);
  });
});
