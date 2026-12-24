export const PLUGIN_ID = "graph-node-weight";
export const PLUGIN_NAME = "Graph Node Weight";

export const DEFAULT_PREFIX = "%%weight:";
export const DEFAULT_SUFFIX = "%%";
export const DEFAULT_REGEX_SOURCE = buildGeneratedSource(DEFAULT_PREFIX, DEFAULT_SUFFIX);

export type DuplicateStrategy = "max" | "min" | "first" | "last";
export type SyntaxPreset = "comment" | "bracket" | "custom";
export type ManualMultipliers = [number, number, number, number, number];

export interface GraphNodeWeightSettings {
  /** Master switch for overriding graph node sizes. */
  enabled: boolean;
  /** Neutral display size before auto/manual coefficients (in Obsidian's graph-size units). */
  baseSize: number;
  /** Lower clamp for the final node size. */
  minSize: number;
  /** Upper clamp for the final node size. */
  maxSize: number;
  autoEnabled: boolean;
  /** 0..1; auto coefficient never exceeds 1 + autoStrength. */
  autoStrength: number;
  manualEnabled: boolean;
  /** Gentle multipliers for manual levels 1..5. No marker means 1.0 (neutral). */
  manualMultipliers: ManualMultipliers;
  duplicateStrategy: DuplicateStrategy;
  syntaxPreset: SyntaxPreset;
  /** Marker prefix followed by the level digit, then the suffix. Also drives autocomplete. */
  manualPrefix: string;
  manualSuffix: string;
  /** Optional advanced regex (with a capture group returning 1..5). Empty = generated from prefix/suffix. */
  customRegex: string;
  autocompleteEnabled: boolean;
}

export const LIMITS = {
  baseSize: { min: 2, max: 40, step: 0.5 },
  minSize: { min: 2, max: 40, step: 0.5 },
  maxSize: { min: 4, max: 80, step: 0.5 },
  autoStrength: { min: 0, max: 1, step: 0.05 },
  manualMultiplier: { min: 0.5, max: 3, step: 0.05 },
} as const;

export const DUPLICATE_STRATEGY_OPTIONS: Record<DuplicateStrategy, string> = {
  max: "取最高等级（默认）",
  min: "取最低等级",
  first: "取正文中最先出现的",
  last: "取正文中最后出现的",
};

export interface SyntaxPresetInfo {
  label: string;
  prefix: string;
  suffix: string;
}

export const SYNTAX_PRESETS: Record<SyntaxPreset, SyntaxPresetInfo> = {
  comment: {
    label: "Obsidian 注释：%%weight:5%%",
    prefix: "%%weight:",
    suffix: "%%",
  },
  bracket: {
    label: "双方括号：[[weight:5]]（会产生内部链接）",
    prefix: "[[weight:",
    suffix: "]]",
  },
  custom: {
    label: "自定义（手动填写前缀、后缀或正则）",
    prefix: "",
    suffix: "",
  },
};

export const DEFAULT_SETTINGS: GraphNodeWeightSettings = {
  enabled: true,
  baseSize: 12,
  minSize: 6,
  maxSize: 40,
  autoEnabled: true,
  autoStrength: 0.6,
  manualEnabled: true,
  manualMultipliers: [0.8, 1.0, 1.25, 1.5, 1.8],
  duplicateStrategy: "max",
  syntaxPreset: "comment",
  manualPrefix: DEFAULT_PREFIX,
  manualSuffix: DEFAULT_SUFFIX,
  customRegex: "",
  autocompleteEnabled: true,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampSetting(value: unknown, fallback: number, min: number, max: number): number {
  return clamp(finiteNumber(value, fallback), min, max);
}

function booleanSetting(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function stringSetting(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function normalizeMultipliers(value: unknown): ManualMultipliers {
  const source = Array.isArray(value) ? value : [];
  const { min, max } = LIMITS.manualMultiplier;
  return DEFAULT_SETTINGS.manualMultipliers.map((fallback, index) =>
    clampSetting(source[index], fallback, min, max),
  ) as ManualMultipliers;
}

function isDuplicateStrategy(value: unknown): value is DuplicateStrategy {
  return value === "max" || value === "min" || value === "first" || value === "last";
}

function isSyntaxPreset(value: unknown): value is SyntaxPreset {
  return value === "comment" || value === "bracket" || value === "custom";
}

/**
 * Coerce persisted/untrusted data.json into a complete, in-range settings object.
 * Unknown fields are dropped; invalid fields fall back to defaults.
 */
export function normalizeSettings(raw: unknown): GraphNodeWeightSettings {
  const data = isRecord(raw) ? raw : {};
  return {
    enabled: booleanSetting(data.enabled, DEFAULT_SETTINGS.enabled),
    baseSize: clampSetting(data.baseSize, DEFAULT_SETTINGS.baseSize, LIMITS.baseSize.min, LIMITS.baseSize.max),
    minSize: clampSetting(data.minSize, DEFAULT_SETTINGS.minSize, LIMITS.minSize.min, LIMITS.minSize.max),
    maxSize: clampSetting(data.maxSize, DEFAULT_SETTINGS.maxSize, LIMITS.maxSize.min, LIMITS.maxSize.max),
    autoEnabled: booleanSetting(data.autoEnabled, DEFAULT_SETTINGS.autoEnabled),
    autoStrength: clampSetting(
      data.autoStrength,
      DEFAULT_SETTINGS.autoStrength,
      LIMITS.autoStrength.min,
      LIMITS.autoStrength.max,
    ),
    manualEnabled: booleanSetting(data.manualEnabled, DEFAULT_SETTINGS.manualEnabled),
    manualMultipliers: normalizeMultipliers(data.manualMultipliers),
    duplicateStrategy: isDuplicateStrategy(data.duplicateStrategy)
      ? data.duplicateStrategy
      : DEFAULT_SETTINGS.duplicateStrategy,
    syntaxPreset: isSyntaxPreset(data.syntaxPreset) ? data.syntaxPreset : DEFAULT_SETTINGS.syntaxPreset,
    manualPrefix: stringSetting(data.manualPrefix, DEFAULT_SETTINGS.manualPrefix),
    manualSuffix: stringSetting(data.manualSuffix, DEFAULT_SETTINGS.manualSuffix),
    customRegex: stringSetting(data.customRegex, DEFAULT_SETTINGS.customRegex),
    autocompleteEnabled: booleanSetting(data.autocompleteEnabled, DEFAULT_SETTINGS.autocompleteEnabled),
  };
}

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Build the default marker regex from a literal prefix and suffix.
 * Only spaces/tabs are allowed around the digit so a marker cannot span lines.
 */
export function buildGeneratedSource(prefix: string, suffix: string): string {
  return `${escapeRegex(prefix)}[ \\t]*([1-5])[ \\t]*${escapeRegex(suffix)}`;
}

export interface CompiledManualSyntax {
  regex: RegExp;
  /** Regex source without delimiters/flags. Compiled with flags "gm". */
  source: string;
  custom: boolean;
  /** Non-null when configuration was invalid and a fallback rule is in use. */
  error: string | null;
  usedFallback: boolean;
}

/**
 * Count capture groups without executing the pattern against note content.
 * `(?:source)|` always matches the empty string and returns one slot per group.
 */
export function countCapturingGroups(source: string): number {
  const probe = new RegExp(`(?:${source})|`, "gm").exec("");
  return probe ? probe.length - 1 : 0;
}

function compileSource(source: string): RegExp {
  const regex = new RegExp(source, "gm");
  if (countCapturingGroups(source) < 1) {
    throw new Error("正则至少需要一个捕获组，用来返回 1–5 的等级");
  }
  return regex;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Compile the active manual-weight matcher. Never throws: invalid custom input
 * degrades to the generated prefix/suffix rule and finally to %%weight:N%%.
 */
export function compileManualSyntax(settings: GraphNodeWeightSettings): CompiledManualSyntax {
  const customText = settings.customRegex.trim();
  let error: string | null = null;

  if (customText.length > 0) {
    try {
      const regex = compileSource(customText);
      return { regex, source: customText, custom: true, error: null, usedFallback: false };
    } catch (err) {
      error = `自定义正则无效：${errorMessage(err)}`;
    }
  }

  const hasParts = settings.manualPrefix.length > 0 || settings.manualSuffix.length > 0;
  if (!error && !hasParts) {
    error = "标记前缀和后缀不能同时为空";
  }

  if (hasParts) {
    const generated = buildGeneratedSource(settings.manualPrefix, settings.manualSuffix);
    try {
      const regex = compileSource(generated);
      return {
        regex,
        source: generated,
        custom: false,
        error: error ? `${error}，已改用由前缀/后缀自动生成的规则。` : null,
        usedFallback: error !== null,
      };
    } catch (generatedError) {
      error = `${error ?? "无法编译标记规则"}；自动生成规则失败：${errorMessage(generatedError)}`;
    }
  }

  return {
    regex: new RegExp(DEFAULT_REGEX_SOURCE, "gm"),
    source: DEFAULT_REGEX_SOURCE,
    custom: false,
    error: error ? `${error}，已回退到默认语法 %%weight:N%%。` : null,
    usedFallback: true,
  };
}

/** Marker inserted by autocomplete and the "insert manual weight" command. */
export function buildManualMarker(settings: Pick<GraphNodeWeightSettings, "manualPrefix" | "manualSuffix">, level: number): string {
  const safeLevel = clamp(Math.round(level), 1, 5);
  return `${settings.manualPrefix}${safeLevel}${settings.manualSuffix}`;
}

/** True when prefix/suffix can produce a non-empty marker. */
export function canInsertManualMarkers(settings: Pick<GraphNodeWeightSettings, "manualPrefix" | "manualSuffix">): boolean {
  return settings.manualPrefix.length > 0 || settings.manualSuffix.length > 0;
}
