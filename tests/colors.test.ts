import { describe, expect, it } from "vitest";
import {
  AUTO_SATURATION_REFERENCES,
  autoProgress,
  COLOR_TIER_COUNT,
  computeWeightRgb,
  computeWeightScore,
  computeWeightTier,
  countInboundLinks,
  hexToRgbNumber,
  manualProgress,
  scoreToTier,
  tierForManualLevel,
  WEIGHT_PALETTE,
  WEIGHT_TIER_RGB,
  type WeightColorConfig,
} from "../src/colors";

const DEFAULT_CONFIG: WeightColorConfig = {
  autoEnabled: true,
  autoStrength: 0.6,
  manualEnabled: true,
};

function tierAutoOnly(backlinks: number): number {
  return computeWeightTier(DEFAULT_CONFIG, backlinks, null);
}

describe("colour palette", () => {
  it("is white, blue, purple, pink, red from low to high", () => {
    expect(WEIGHT_PALETTE.map((entry) => entry.name)).toEqual(["白", "蓝", "紫", "粉", "红"]);
    expect(WEIGHT_PALETTE.map((entry) => entry.hex)).toEqual([
      "#FFFFFF",
      "#4C9AFF",
      "#A66BFF",
      "#FF6FB5",
      "#FF4D4F",
    ]);
    expect(COLOR_TIER_COUNT).toBe(5);
    expect(WEIGHT_PALETTE).toHaveLength(COLOR_TIER_COUNT);
  });

  it("parses hex strings to 0xRRGGBB numbers", () => {
    expect(hexToRgbNumber("#FFFFFF")).toBe(0xffffff);
    expect(hexToRgbNumber("#4C9AFF")).toBe(0x4c9aff);
    expect(hexToRgbNumber("000000")).toBe(0x000000);
    expect(hexToRgbNumber("#ff4d4f")).toBe(0xff4d4f);
    expect(hexToRgbNumber("not-a-color")).toBe(0xffffff);
    expect(hexToRgbNumber("#12345")).toBe(0xffffff);
  });

  it("maps palette entries to distinct tint integers", () => {
    expect(WEIGHT_TIER_RGB).toHaveLength(5);
    expect(new Set(WEIGHT_TIER_RGB).size).toBe(5);
    expect(WEIGHT_TIER_RGB[0]).toBe(0xffffff);
    expect(WEIGHT_TIER_RGB[4]).toBe(0xff4d4f);
  });

  it("returns the matching palette entry for manual levels 1..5", () => {
    expect(tierForManualLevel(1).name).toBe("白");
    expect(tierForManualLevel(2).name).toBe("蓝");
    expect(tierForManualLevel(3).name).toBe("紫");
    expect(tierForManualLevel(4).name).toBe("粉");
    expect(tierForManualLevel(5).name).toBe("红");
    expect(tierForManualLevel(0).name).toBe("白");
    expect(tierForManualLevel(99).name).toBe("红");
  });
});

describe("countInboundLinks", () => {
  it("sums every inbound link per target", () => {
    const counts = countInboundLinks({
      "a.md": { "b.md": 2, "c.md": 1 },
      "b.md": { "c.md": 3 },
      "c.md": { "a.md": 1 },
    });
    expect(counts.get("a.md")).toBe(1);
    expect(counts.get("b.md")).toBe(2);
    expect(counts.get("c.md")).toBe(4);
  });

  it("ignores self-links", () => {
    const counts = countInboundLinks({ "a.md": { "a.md": 5, "b.md": 1 } });
    expect(counts.has("a.md")).toBe(false);
    expect(counts.get("b.md")).toBe(1);
  });

  it("counts repeated links from one source (resolvedLinks stores occurrence counts)", () => {
    const counts = countInboundLinks({ "a.md": { "b.md": 7 } });
    expect(counts.get("b.md")).toBe(7);
  });

  it("tolerates malformed input", () => {
    expect(countInboundLinks(null).size).toBe(0);
    expect(countInboundLinks(undefined).size).toBe(0);
    const counts = countInboundLinks({
      "a.md": undefined,
      "b.md": { "c.md": Number.NaN, "d.md": -2, "e.md": Number.POSITIVE_INFINITY, "f.md": 1, "g.md": "3" as unknown as number },
      "h.md": "nope" as unknown as Record<string, number>,
    });
    expect([...counts.keys()]).toEqual(["f.md"]);
    expect(counts.get("f.md")).toBe(1);
  });
});

describe("autoProgress", () => {
  it("is 0 at zero/negative/non-finite and 1 at saturation", () => {
    expect(autoProgress(0)).toBe(0);
    expect(autoProgress(-3)).toBe(0);
    expect(autoProgress(Number.NaN)).toBe(0);
    expect(autoProgress(AUTO_SATURATION_REFERENCES)).toBe(1);
    expect(autoProgress(1000)).toBe(1);
  });

  it("grows smoothly and monotonically for 1..16 references", () => {
    const one = autoProgress(1);
    expect(one).toBeGreaterThan(0.2);
    expect(one).toBeLessThan(0.3);
    let previous = 0;
    for (let count = 1; count <= AUTO_SATURATION_REFERENCES; count++) {
      const current = autoProgress(count);
      expect(current).toBeGreaterThan(previous);
      expect(current).toBeLessThanOrEqual(1);
      previous = current;
    }
  });

  it("is deterministic for the documented reference points", () => {
    expect(autoProgress(4)).toBeCloseTo(0.568, 3);
    expect(autoProgress(16)).toBe(1);
  });
});

describe("manualProgress", () => {
  it("maps levels 1..5 linearly onto 0..1", () => {
    expect(manualProgress(1)).toBe(0);
    expect(manualProgress(2)).toBe(0.25);
    expect(manualProgress(3)).toBe(0.5);
    expect(manualProgress(4)).toBe(0.75);
    expect(manualProgress(5)).toBe(1);
  });

  it("ignores missing, out-of-range and non-integer levels", () => {
    for (const value of [null, undefined, 0, 6, -1, 2.5, Number.NaN]) {
      expect(manualProgress(value as number | null | undefined)).toBe(0);
    }
  });
});

describe("computeWeightScore", () => {
  it("returns 0 with no links and no marker", () => {
    expect(computeWeightScore(DEFAULT_CONFIG, 0, null)).toBe(0);
  });

  it("adds automatic and manual shares and clamps at 1", () => {
    expect(computeWeightScore(DEFAULT_CONFIG, 4, null)).toBeCloseTo(0.6 * autoProgress(4), 6);
    expect(computeWeightScore(DEFAULT_CONFIG, 0, 3)).toBe(0.5);
    expect(computeWeightScore(DEFAULT_CONFIG, 1000, 5)).toBe(1);
    expect(computeWeightScore(DEFAULT_CONFIG, 4, 4)).toBeCloseTo(Math.min(1, 0.75 + 0.6 * autoProgress(4)), 6);
  });

  it("respects the auto/manual switches and strength", () => {
    expect(computeWeightScore({ ...DEFAULT_CONFIG, autoEnabled: false }, 100, 3)).toBe(0.5);
    expect(computeWeightScore({ ...DEFAULT_CONFIG, manualEnabled: false }, 100, 5)).toBeCloseTo(0.6, 6);
    expect(computeWeightScore({ ...DEFAULT_CONFIG, autoStrength: 0 }, 100, 1)).toBe(0);
    expect(computeWeightScore({ ...DEFAULT_CONFIG, autoStrength: 1 }, 16, null)).toBe(1);
    expect(computeWeightScore({ autoEnabled: false, autoStrength: 0.6, manualEnabled: false }, 16, 5)).toBe(0);
  });
});

describe("scoreToTier", () => {
  it("splits 0..1 into five equal tiers", () => {
    expect(scoreToTier(0)).toBe(0);
    expect(scoreToTier(0.1999)).toBe(0);
    expect(scoreToTier(0.2)).toBe(1);
    expect(scoreToTier(0.3999)).toBe(1);
    expect(scoreToTier(0.4)).toBe(2);
    expect(scoreToTier(0.6)).toBe(3);
    expect(scoreToTier(0.8)).toBe(4);
    expect(scoreToTier(1)).toBe(4);
  });

  it("clamps out-of-range and non-finite input", () => {
    expect(scoreToTier(-5)).toBe(0);
    expect(scoreToTier(5)).toBe(4);
    expect(scoreToTier(Number.NaN)).toBe(0);
    expect(scoreToTier(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("computeWeightTier with default settings", () => {
  it("maps manual levels 1..5 to the five colours", () => {
    expect(computeWeightTier(DEFAULT_CONFIG, 0, 1)).toBe(0);
    expect(computeWeightTier(DEFAULT_CONFIG, 0, 2)).toBe(1);
    expect(computeWeightTier(DEFAULT_CONFIG, 0, 3)).toBe(2);
    expect(computeWeightTier(DEFAULT_CONFIG, 0, 4)).toBe(3);
    expect(computeWeightTier(DEFAULT_CONFIG, 0, 5)).toBe(4);
    expect(computeWeightTier(DEFAULT_CONFIG, 0, null)).toBe(0);
  });

  it("maps backlinks alone: 0-1 white, 2-5 blue, 6-15 purple, 16+ pink", () => {
    expect(tierAutoOnly(0)).toBe(0);
    expect(tierAutoOnly(1)).toBe(0);
    expect(tierAutoOnly(2)).toBe(1);
    expect(tierAutoOnly(5)).toBe(1);
    expect(tierAutoOnly(6)).toBe(2);
    expect(tierAutoOnly(15)).toBe(2);
    expect(tierAutoOnly(16)).toBe(3);
    expect(tierAutoOnly(100)).toBe(3);
  });

  it("never reaches red from backlinks alone at default strength", () => {
    for (const count of [0, 1, 2, 5, 6, 16, 100, 100000]) {
      expect(tierAutoOnly(count)).toBeLessThan(4);
    }
  });

  it("lets higher manual levels combine with backlinks to reach red", () => {
    expect(computeWeightTier(DEFAULT_CONFIG, 0, 4)).toBe(3);
    expect(computeWeightTier(DEFAULT_CONFIG, 1, 4)).toBe(4);
    expect(computeWeightTier(DEFAULT_CONFIG, 8, 3)).toBe(4);
    expect(computeWeightTier(DEFAULT_CONFIG, 2, 2)).toBe(2);
    expect(computeWeightTier(DEFAULT_CONFIG, 12, 2)).toBe(3);
  });

  it("is monotonic in backlinks and manual level", () => {
    let previous = -1;
    for (let count = 0; count <= 40; count++) {
      const tier = tierAutoOnly(count);
      expect(tier).toBeGreaterThanOrEqual(previous);
      previous = tier;
    }
    previous = -1;
    for (let level = 1; level <= 5; level++) {
      const tier = computeWeightTier(DEFAULT_CONFIG, 0, level);
      expect(tier).toBeGreaterThanOrEqual(previous);
      previous = tier;
    }
  });

  it("returns the palette tint for the computed tier", () => {
    expect(computeWeightRgb(DEFAULT_CONFIG, 0, null)).toBe(WEIGHT_TIER_RGB[0]);
    expect(computeWeightRgb(DEFAULT_CONFIG, 0, 2)).toBe(WEIGHT_TIER_RGB[1]);
    expect(computeWeightRgb(DEFAULT_CONFIG, 0, 5)).toBe(WEIGHT_TIER_RGB[4]);
  });
});
