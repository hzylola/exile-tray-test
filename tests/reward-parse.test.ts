import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatMatchedPrice, matchPriceName } from "../src/core/recognition/matchPrice.js";
import { parseRewardLine, rewardLabel } from "../src/core/recognition/parseReward.js";
import { scanUsesNetwork } from "../src/core/recognition/scan.js";
import { PriceLine } from "../src/core/prices/types.js";
import { sanitizeSettings } from "../src/core/settings.js";

const fixture = JSON.parse(readFileSync(join(__dirname, "fixtures/runeshape/poe2-prices.json"), "utf8")) as {
  lines: PriceLine[];
};

describe("reward line parsing", () => {
  it("reads an optional quantity and defaults to one", () => {
    expect(parseRewardLine("2x Gemcutter's Prism")).toMatchObject({ quantity: 2, name: "Gemcutter's Prism", tradeable: true });
    expect(parseRewardLine("Uncut Spirit Gem")).toMatchObject({ quantity: 1, name: "Uncut Spirit Gem", tradeable: true });
    expect(parseRewardLine("3x Greater Exalted Orb")).toMatchObject({ quantity: 3, name: "Greater Exalted Orb" });
    expect(parseRewardLine("2x0rb of Transmutation")).toMatchObject({ quantity: 2, name: "Orb of Transmutation" });
    expect(parseRewardLine("2x.Glassblower's Bauble")).toMatchObject({ quantity: 2, name: "Glassblower's Bauble" });
    expect(parseRewardLine("1x Uncut Skill Gem (Level 20)")).toMatchObject({ quantity: 1, name: "Uncut Skill Gem (Level 20)" });
    expect(parseRewardLine("xx Thaumaturgic Flux (Level 20)")).toMatchObject({ quantity: 1, name: "Thaumaturgic Flux (Level 20)" });
    expect(parseRewardLine("i, Uncut Skill Gem")).toMatchObject({ quantity: 1, name: "Uncut Skill Gem" });
  });

  it("labels skill, support, unique, and Verisium rows without pricing them", () => {
    expect(rewardLabel("Skill Level 20: Conductive Runes")).toBe("no-data");
    expect(rewardLabel("Support: Concussive Runes")).toBe("no-data");
    expect(rewardLabel("Skill: Repulsion")).toBe("no-data");
    expect(rewardLabel("Unique Jewellery")).toBe("no-data");
    expect(rewardLabel("Unique Belt")).toBe("no-data");
    expect(rewardLabel("Unique Ring")).toBe("no-data");
    expect(rewardLabel("Rare Unique Item")).toBe("no-data");
    expect(rewardLabel("Very Rare Unique item")).toBe("no-data");
    expect(rewardLabel("Verisium Pile")).toBe("not-tradeable");
    expect(rewardLabel("Saqawal's Rune of Memory")).toBeNull();
    expect(rewardLabel("Headhunter")).toBeNull();
    for (const line of [
      "Skill Level 20: Conductive Runes",
      "Support: Concussive Runes",
      "Skill: Repulsion",
      "Verisium Pile",
      "Unique Jewellery",
      "Unique Belt",
    ]) {
      expect(parseRewardLine(line).tradeable).toBe(false);
    }
  });

  it("matches OCR quirks against the local price table", () => {
    expect(matchPriceName("Glassblower's Bauble", fixture.lines).line?.name).toBe("Glassblower's Bauble");
    expect(matchPriceName("Glassblower's Baub1e", fixture.lines).line?.name).toBe("Glassblower's Bauble");
    expect(matchPriceName("Vorana's Saga", fixture.lines).line?.name).toBe("Vorana's Saga");
    expect(matchPriceName("Verisium Pile", fixture.lines).kind).toBe("none");
    const spirit = matchPriceName("Uncut Spirit Gem", fixture.lines);
    expect(spirit.kind).toBe("range");
    expect(spirit.lines.length).toBeGreaterThan(3);
    const skill = matchPriceName("Uncut Skill Gem", fixture.lines);
    expect(skill.kind).toBe("range");
    expect(matchPriceName("Uncut Skill Gem (Level 20)", fixture.lines).line?.name).toBe("Uncut Skill Gem (Level 20)");
    expect(matchPriceName("Uncut Spirit Gem (Level 20)", fixture.lines).line?.name).toBe("Uncut Spirit Gem (Level 20)");
    expect(matchPriceName("Uncut Spirit Gem (Level 20)", fixture.lines).kind).toBe("exact");
    const supportLines = [1, 2, 3].map((level) => ({
      ...fixture.lines[0],
      name: `Uncut Support Gem (Level ${level})`,
      kind: "exchange" as const,
    }));
    expect(matchPriceName("Uncut Support Gem", supportLines).kind).toBe("range");
    expect(matchPriceName("Uncut Support Gem (Level 2)", supportLines).line?.name).toBe("Uncut Support Gem (Level 2)");
  });

  it("multiplies the unit price by quantity and shows only the row total", () => {
    const match = matchPriceName("Greater Exalted Orb", fixture.lines);
    const one = formatMatchedPrice(match, 1);
    const three = formatMatchedPrice(match, 3);
    expect(one?.text).toBeTruthy();
    expect(three?.detail).toBeNull();
    expect(three?.text).not.toBe(one?.text);
    for (const currency of ["ecd", "cd", "auto", "divine", "exalted", "chaos"] as const) {
      const formatted = formatMatchedPrice(match, 2, currency);
      expect(formatted?.detail).toBeNull();
      expect(formatted?.text).toBeTruthy();
      expect(formatted?.text).not.toMatch(/×/);
    }
  });

  it("keeps the scan function local and the overlay timeout configurable", () => {
    expect(scanUsesNetwork()).toBe(false);
    expect(sanitizeSettings({ overlayTimeoutSeconds: 20 }).overlayTimeoutSeconds).toBe(20);
    expect(sanitizeSettings({ overlayTimeoutSeconds: 1 }).overlayTimeoutSeconds).toBe(3);
  });
});
