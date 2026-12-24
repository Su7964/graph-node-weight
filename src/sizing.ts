import { clamp } from "./settings";

/**
 * Inbound link count at which the automatic coefficient reaches its ceiling.
 * log2 growth gives clear separation for 1..16 references, then saturates so
 * mega-hubs cannot explode. Default strength 0.6 => coefficient range 1.0..1.6.
 */
export const AUTO_SATURATION_REFERENCES = 16;

export const AUTO_COEFFICIENT_MIN = 1;
export const AUTO_COEFFICIENT_MAX = 1 + 1; // strength is clamped to 0..1

export type ResolvedLinksLike = Record<string, Record<string, number> | undefined>;

export interface SizingConfig {
  baseSize: number;
  minSize: number;
  maxSize: number;
  autoEnabled: boolean;
  autoStrength: number;
  manualEnabled: boolean;
  manualMultipliers: readonly number[];
}

/**
 * Sum resolved inbound links per target path. Self-links are ignored.
 * resolvedLinks already excludes links inside code/frontmatter/URLs and
 * counts every link occurrence (repeated links in the same source add up).
 */
export function countInboundLinks(resolved: ResolvedLinksLike | null | undefined): Map<string, number> {
  const counts = new Map<string, number>();
  if (!resolved || typeof resolved !== "object") return counts;

  for (const source of Object.keys(resolved)) {
    const row = resolved[source];
    if (!row || typeof row !== "object") continue;
    for (const target of Object.keys(row)) {
      if (target === source) continue;
      const raw = row[target];
      const amount = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 0;
      if (amount === 0) continue;
      counts.set(target, (counts.get(target) ?? 0) + amount);
    }
  }
  return counts;
}

/**
 * Smooth automatic coefficient:
 *   auto(c) = 1 + strength * min(1, log2(1 + c) / log2(1 + 16))
 *
 * c=0 -> 1, c=1 -> ~1.147 at default strength, c=16+ -> 1.6 at default strength.
 */
export function autoCoefficient(backlinkCount: number, strength: number): number {
  if (!Number.isFinite(backlinkCount) || backlinkCount <= 0) return 1;
  if (!Number.isFinite(strength) || strength <= 0) return 1;

  const safeStrength = clamp(strength, 0, 1);
  const references = Math.min(backlinkCount, AUTO_SATURATION_REFERENCES);
  const progress = Math.log2(1 + references) / Math.log2(1 + AUTO_SATURATION_REFERENCES);
  return 1 + safeStrength * clamp(progress, 0, 1);
}

/**
 * Manual coefficient for a level 1..5. No marker (null) is neutral 1.0, so
 * unmarked notes are not silently treated as level 1.
 */
export function manualCoefficient(level: number | null | undefined, multipliers: readonly number[]): number {
  if (typeof level !== "number" || !Number.isInteger(level) || level < 1 || level > 5) return 1;
  const value = multipliers[level - 1];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 1;
}

/** final = clamp(baseSize * autoCoefficient * manualCoefficient, minSize, maxSize) */
export function computeNodeSize(
  config: SizingConfig,
  inboundCount: number,
  manualLevel: number | null | undefined,
): number {
  const lo = Math.min(config.minSize, config.maxSize);
  const hi = Math.max(config.minSize, config.maxSize);
  const base = Number.isFinite(config.baseSize) && config.baseSize > 0 ? config.baseSize : 1;

  const auto = config.autoEnabled ? autoCoefficient(inboundCount, config.autoStrength) : 1;
  const manual = config.manualEnabled ? manualCoefficient(manualLevel, config.manualMultipliers) : 1;
  const finalSize = base * auto * manual;

  if (!Number.isFinite(finalSize)) return clamp(1, lo, hi);
  return clamp(finalSize, lo, hi);
}

export interface SizeBreakdown {
  auto: number;
  manual: number;
  raw: number;
  size: number;
}

/** Same formula as computeNodeSize, with intermediate coefficients for diagnostics/tests. */
export function explainNodeSize(
  config: SizingConfig,
  inboundCount: number,
  manualLevel: number | null | undefined,
): SizeBreakdown {
  const lo = Math.min(config.minSize, config.maxSize);
  const hi = Math.max(config.minSize, config.maxSize);
  const base = Number.isFinite(config.baseSize) && config.baseSize > 0 ? config.baseSize : 1;
  const auto = config.autoEnabled ? autoCoefficient(inboundCount, config.autoStrength) : 1;
  const manual = config.manualEnabled ? manualCoefficient(manualLevel, config.manualMultipliers) : 1;
  const raw = base * auto * manual;
  return { auto, manual, raw, size: Number.isFinite(raw) ? clamp(raw, lo, hi) : clamp(1, lo, hi) };
}
