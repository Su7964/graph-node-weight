import { clamp } from "./settings";

/**
 * Inbound link count at which the automatic share reaches its ceiling.
 * log2 growth separates 1..16 references clearly, then saturates so mega-hubs
 * cannot push every node into the same top colour.
 */
export const AUTO_SATURATION_REFERENCES = 16;

/** Number of colour tiers: white -> blue -> purple -> pink -> red. */
export const COLOR_TIER_COUNT = 5;

export interface WeightPaletteEntry {
  /** Short Chinese colour name shown in the settings UI and suggestions. */
  name: string;
  /** CSS hex colour used in the UI. */
  hex: string;
  /** 0xRRGGBB integer used as the PIXI tint in Obsidian's graph renderer. */
  rgb: number;
}

export function hexToRgbNumber(hex: string): number {
  const normalized = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) return 0xffffff;
  return Number.parseInt(normalized, 16);
}

const PALETTE_DEFINITION = [
  { name: "白", hex: "#FFFFFF" },
  { name: "蓝", hex: "#4C9AFF" },
  { name: "紫", hex: "#A66BFF" },
  { name: "粉", hex: "#FF6FB5" },
  { name: "红", hex: "#FF4D4F" },
] as const;

/**
 * Low -> high weight colours. Edit this table and rebuild to change the palette.
 * Index = colour tier (0..4).
 */
export const WEIGHT_PALETTE: readonly WeightPaletteEntry[] = PALETTE_DEFINITION.map((entry) => ({
  name: entry.name,
  hex: entry.hex,
  rgb: hexToRgbNumber(entry.hex),
}));

export type WeightTier = 0 | 1 | 2 | 3 | 4;

/** 0xRRGGBB tint per tier, aligned with WEIGHT_PALETTE. */
export const WEIGHT_TIER_RGB: readonly number[] = WEIGHT_PALETTE.map((entry) => entry.rgb);

/** One-line description of what typically produces each tier (for UI hints/README). */
export const WEIGHT_TIER_HINTS: readonly string[] = [
  "无引用且无标记，或仅 1 级标记",
  "2 级标记，或 2–5 条反向链接",
  "3 级标记，或 6–15 条反向链接",
  "4 级标记，或 16 条以上反向链接",
  "5 级标记，或高等级叠加较多引用",
];

export interface WeightColorConfig {
  autoEnabled: boolean;
  autoStrength: number;
  manualEnabled: boolean;
}

export type ResolvedLinksLike = Record<string, Record<string, number> | undefined>;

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
 * Smooth 0..1 growth curve for automatic weight:
 *   progress(c) = min(1, log2(1 + c) / log2(1 + 16))
 * c=0 -> 0, c=1 -> ~0.25, c=4 -> ~0.57, c=16+ -> 1.
 */
export function autoProgress(inboundCount: number): number {
  if (!Number.isFinite(inboundCount) || inboundCount <= 0) return 0;
  const references = Math.min(inboundCount, AUTO_SATURATION_REFERENCES);
  return clamp(Math.log2(1 + references) / Math.log2(1 + AUTO_SATURATION_REFERENCES), 0, 1);
}

/**
 * Manual level 1..5 mapped linearly to 0..1 (1 -> 0, 2 -> 0.25, 3 -> 0.5,
 * 4 -> 0.75, 5 -> 1). No marker or an invalid level contributes 0.
 */
export function manualProgress(level: number | null | undefined): number {
  if (typeof level !== "number" || !Number.isInteger(level) || level < 1 || level > 5) return 0;
  return (level - 1) / (COLOR_TIER_COUNT - 1);
}

/**
 * Combined weight score in 0..1:
 *   score = autoStrength * autoProgress(backlinks)   (when auto weight is on)
 *         + manualProgress(level)                    (when manual weight is on)
 *
 * The default strength 0.6 lets pure backlinks reach tier 3 (pink) at 16+
 * references; tier 4 (red) is reserved for manual level 5 or manual levels
 * boosted by backlinks.
 */
export function computeWeightScore(
  config: WeightColorConfig,
  inboundCount: number,
  manualLevel: number | null | undefined,
): number {
  if (!config) return 0;
  const autoPart = config.autoEnabled ? clamp(config.autoStrength, 0, 1) * autoProgress(inboundCount) : 0;
  const manualPart = config.manualEnabled ? manualProgress(manualLevel) : 0;
  return clamp(autoPart + manualPart, 0, 1);
}

/** Quantise a 0..1 score into 5 equal tiers; 0 -> white, 1 -> red. */
export function scoreToTier(score: number): WeightTier {
  if (!Number.isFinite(score)) return 0;
  const scaled = clamp(score, 0, 1) * COLOR_TIER_COUNT;
  return clamp(Math.floor(scaled + 1e-9), 0, COLOR_TIER_COUNT - 1) as WeightTier;
}

/** Combined weight -> colour tier index 0..4. */
export function computeWeightTier(
  config: WeightColorConfig,
  inboundCount: number,
  manualLevel: number | null | undefined,
): WeightTier {
  return scoreToTier(computeWeightScore(config, inboundCount, manualLevel));
}

/** 0xRRGGBB tint for a computed score. */
export function computeWeightRgb(
  config: WeightColorConfig,
  inboundCount: number,
  manualLevel: number | null | undefined,
): number {
  return WEIGHT_TIER_RGB[computeWeightTier(config, inboundCount, manualLevel)];
}

/** Palette entry for a manual level 1..5 used on its own (1 = white ... 5 = red). */
export function tierForManualLevel(level: number): WeightPaletteEntry {
  const safeLevel = typeof level === "number" && Number.isFinite(level) ? clamp(Math.round(level), 1, 5) : 1;
  return WEIGHT_PALETTE[safeLevel - 1];
}
