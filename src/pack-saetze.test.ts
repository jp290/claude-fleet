// DER SATZ JE PACK (Stück 6, Punkt 4): was das Startfenster zu einem Pack sagt, steht so da, wie die feste Fassung ihn nennt; „short“ ist aus working-with-the-owner heraus,
// weil der Owner „[Zitat entfernt]“ gesagt hat.
import { describe, expect, test } from "bun:test";
import { PACK_GIBT } from "./pack-saetze";

describe("der Satz je Pack", () => {
  test("die zwölf Sätze der festen Fassung", () => {
    expect(PACK_GIBT["working-with-the-owner"]).toBe("Understands what you mean, answers with thought, and leaves your decisions to you.");
    expect(PACK_GIBT["entering-fleet"]).toBe("Sets you up: from what you brought to an agent of your own that you can change and share.");
    expect(PACK_GIBT["thinking-it-through"]).toBe("Thinks a question through with you before anything is built, and keeps the record.");
    expect(PACK_GIBT["showing-steps"]).toBe("Writes every step you take in Fleet in bold on its own line.");
    expect(PACK_GIBT["operating-a-constellation"]).toBe("Decides where a request goes: itself, a running seat or a new one, and judges what comes back.");
    expect(PACK_GIBT["setting-up-agents"]).toBe("Sets up an agent or a team from its five parts, with a goal it can check.");
    expect(PACK_GIBT["making-a-pack"]).toBe("Writes what it learned as a context pack that other agents can read.");
    expect(PACK_GIBT["finishing-desktop-work"]).toBe("Finishes work outside the repo, in a browser, mail or calendar, and says where the result lies.");
    expect(PACK_GIBT["clean-and-effective-code"]).toBe("Demands more of code it accepts than that it works.");
    expect(PACK_GIBT["how-fleet-remembers"]).toBe("Puts what it learned where the next agent finds it.");
    expect(PACK_GIBT["fleet-doors"]).toBe("Works through Fleet's doors with its own token: which door does what.");
    expect(PACK_GIBT["no-longer-humans-hard"]).toBe("When it hands work to other agents, it asks them for proof every time.");
  });
  test("die heutigen Sätze der übrigen Packs bleiben", () => {
    expect(Object.keys(PACK_GIBT).sort()).toEqual(expect.arrayContaining(["who-it-is-for", "building-an-agent", "advanced-features", "no-longer-humans-gentle", "your-seat-in-fleet", "sharpening-an-order", "system-concept", "sharpen3"]));
    expect(PACK_GIBT["who-it-is-for"]).toBe("Checks its work from the user's side, not only with tests.");
    expect(Object.values(PACK_GIBT).some((s) => /\bshort\b/.test(s))).toBe(false);
  });
});
