import { describe, expect, it } from "vitest";
import {
  buildManualMarker,
  buildGeneratedSource,
  canInsertManualMarkers,
  compileManualSyntax,
  countCapturingGroups,
  DEFAULT_SETTINGS,
  escapeRegex,
  normalizeSettings,
  SYNTAX_PRESETS,
} from "../src/settings";
import { extractManualWeights } from "../src/markdown";

describe("normalizeSettings", () => {
  it("returns complete defaults for null, primitives and arrays", () => {
    for (const raw of [null, undefined, 42, "x", [], true]) {
      expect(normalizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
    }
    const normalized = normalizeSettings(undefined);
    expect(normalized).not.toBe(DEFAULT_SETTINGS);
    expect(normalized.manualMultipliers).not.toBe(DEFAULT_SETTINGS.manualMultipliers);
  });

  it("keeps valid partial overrides and drops unknown fields", () => {
    const settings = normalizeSettings({
      baseSize: 16,
      autoStrength: 0.4,
      manualMultipliers: [0.9, 1.05, 1.2, 1.5, 2],
      duplicateStrategy: "min",
      manualPrefix: "{{w:",
      manualSuffix: "}}",
      customRegex: "x",
      unknownField: "ignored",
    });
    expect(settings.baseSize).toBe(16);
    expect(settings.autoStrength).toBe(0.4);
    expect(settings.manualMultipliers).toEqual([0.9, 1.05, 1.2, 1.5, 2]);
    expect(settings.duplicateStrategy).toBe("min");
    expect(settings.manualPrefix).toBe("{{w:");
    expect(settings.manualSuffix).toBe("}}");
    expect(settings.customRegex).toBe("x");
    expect(settings.enabled).toBe(true);
    expect("unknownField" in settings).toBe(false);
  });

  it("clamps numeric fields to their allowed ranges", () => {
    const settings = normalizeSettings({
      baseSize: 999,
      minSize: -10,
      maxSize: 1,
      autoStrength: 5,
      manualMultipliers: [-1, 0.7, 1, 2, 99],
    });
    expect(settings.baseSize).toBe(40);
    expect(settings.minSize).toBe(2);
    expect(settings.maxSize).toBe(4);
    expect(settings.autoStrength).toBe(1);
    expect(settings.manualMultipliers).toEqual([0.5, 0.7, 1, 2, 3]);
  });

  it("fills missing multiplier slots and replaces non-finite values with defaults", () => {
    const partial = normalizeSettings({ manualMultipliers: [1.2, Number.NaN, "2"] });
    expect(partial.manualMultipliers).toEqual([1.2, 1.0, 1.25, 1.5, 1.8]);

    const nonFinite = normalizeSettings({
      baseSize: Number.POSITIVE_INFINITY,
      autoStrength: Number.NaN,
      minSize: "10",
      maxSize: null,
    });
    expect(nonFinite.baseSize).toBe(DEFAULT_SETTINGS.baseSize);
    expect(nonFinite.autoStrength).toBe(DEFAULT_SETTINGS.autoStrength);
    expect(nonFinite.minSize).toBe(DEFAULT_SETTINGS.minSize);
    expect(nonFinite.maxSize).toBe(DEFAULT_SETTINGS.maxSize);
  });

  it("falls back for invalid enum and non-matching string fields", () => {
    const settings = normalizeSettings({
      duplicateStrategy: "median",
      syntaxPreset: "html",
      manualPrefix: 5,
      manualSuffix: null,
      customRegex: {},
      enabled: "yes",
      autoEnabled: 0,
      manualEnabled: null,
      autocompleteEnabled: "true",
    });
    expect(settings.duplicateStrategy).toBe("max");
    expect(settings.syntaxPreset).toBe("comment");
    expect(settings.manualPrefix).toBe(DEFAULT_SETTINGS.manualPrefix);
    expect(settings.manualSuffix).toBe(DEFAULT_SETTINGS.manualSuffix);
    expect(settings.customRegex).toBe("");
    expect(settings.enabled).toBe(true);
    expect(settings.autoEnabled).toBe(true);
    expect(settings.manualEnabled).toBe(true);
    expect(settings.autocompleteEnabled).toBe(true);
  });

  it("does not mutate the input object or its arrays", () => {
    const raw = { manualMultipliers: [9, 9, 9, 9, 9], baseSize: 1000 };
    const snapshot = JSON.stringify(raw);
    const settings = normalizeSettings(raw);
    settings.manualMultipliers[0] = 123;
    expect(JSON.stringify(raw)).toBe(snapshot);
    expect(raw.manualMultipliers[0]).toBe(9);
  });
});

describe("manual syntax compilation", () => {
  it("compiles the default %%weight:N%% rule with global + multiline flags", () => {
    const syntax = compileManualSyntax(DEFAULT_SETTINGS);
    expect(syntax.error).toBeNull();
    expect(syntax.usedFallback).toBe(false);
    expect(syntax.custom).toBe(false);
    expect(syntax.source).toBe(buildGeneratedSource("%%weight:", "%%"));
    expect(extractManualWeights("%%weight:4%%", syntax.regex)).toEqual([4]);
    expect(extractManualWeights("%%weight:4%%", syntax.regex)).toEqual([4]);
  });

  it("falls back to the default rule when the custom regex is invalid", () => {
    const syntax = compileManualSyntax(normalizeSettings({ ...DEFAULT_SETTINGS, customRegex: "([a-" }));
    expect(syntax.error).toContain("自定义正则无效");
    expect(syntax.usedFallback).toBe(true);
    expect(syntax.source).toBe(buildGeneratedSource(DEFAULT_SETTINGS.manualPrefix, DEFAULT_SETTINGS.manualSuffix));
    expect(extractManualWeights("%%weight:2%%", syntax.regex)).toEqual([2]);
  });

  it("rejects a custom regex without any capture group", () => {
    const syntax = compileManualSyntax(
      normalizeSettings({ ...DEFAULT_SETTINGS, customRegex: "%%weight:[1-5]%%" }),
    );
    expect(syntax.error).toContain("捕获组");
    expect(syntax.usedFallback).toBe(true);
    expect(countCapturingGroups("%%weight:[1-5]%%")).toBe(0);
    expect(countCapturingGroups("%%weight:([1-5])%%")).toBe(1);
    expect(countCapturingGroups("(?:a)(b)(?<n>c)")).toBe(2);
  });

  it("reports an error but still works when both prefix and suffix are empty", () => {
    const syntax = compileManualSyntax(normalizeSettings({ ...DEFAULT_SETTINGS, manualPrefix: "", manualSuffix: "" }));
    expect(syntax.error).toContain("不能同时为空");
    expect(syntax.usedFallback).toBe(true);
    expect(extractManualWeights("%%weight:3%% 3", syntax.regex)).toEqual([3]);
  });

  it("handles regex metacharacters in a generated prefix/suffix", () => {
    const syntax = compileManualSyntax(
      normalizeSettings({ ...DEFAULT_SETTINGS, manualPrefix: "[[w.(", manualSuffix: ")]]" }),
    );
    expect(syntax.error).toBeNull();
    expect(extractManualWeights("[[w.(5)]] [[w.(1)]] [[w.(9)]]", syntax.regex)).toEqual([5, 1]);
    expect(escapeRegex("a.b+c(d)[e]{f}^$|\\")).toBe(String.raw`a\.b\+c\(d\)\[e\]\{f\}\^\$\|\\`);
  });

  it("keeps the bracket preset available as a preset descriptor", () => {
    expect(SYNTAX_PRESETS.bracket.prefix).toBe("[[weight:");
    expect(SYNTAX_PRESETS.bracket.suffix).toBe("]]");
    expect(SYNTAX_PRESETS.comment.prefix).toBe("%%weight:");
    expect(SYNTAX_PRESETS.comment.suffix).toBe("%%");
  });
});

describe("marker building", () => {
  it("builds markers for levels 1..5 and clamps out-of-range levels", () => {
    expect(buildManualMarker(DEFAULT_SETTINGS, 1)).toBe("%%weight:1%%");
    expect(buildManualMarker(DEFAULT_SETTINGS, 5)).toBe("%%weight:5%%");
    expect(buildManualMarker(DEFAULT_SETTINGS, 0)).toBe("%%weight:1%%");
    expect(buildManualMarker(DEFAULT_SETTINGS, 9)).toBe("%%weight:5%%");
    expect(buildManualMarker(DEFAULT_SETTINGS, 2.6)).toBe("%%weight:3%%");
    expect(buildManualMarker({ manualPrefix: "[[weight:", manualSuffix: "]]" }, 4)).toBe("[[weight:4]]");
  });

  it("knows when insertion is possible", () => {
    expect(canInsertManualMarkers(DEFAULT_SETTINGS)).toBe(true);
    expect(canInsertManualMarkers({ manualPrefix: "", manualSuffix: "" })).toBe(false);
    expect(canInsertManualMarkers({ manualPrefix: "@@", manualSuffix: "" })).toBe(true);
  });

  it("round-trips every generated marker through the matcher", () => {
    for (const preset of Object.values(SYNTAX_PRESETS)) {
      if (!preset.prefix && !preset.suffix) continue;
      const settings = normalizeSettings({ ...DEFAULT_SETTINGS, manualPrefix: preset.prefix, manualSuffix: preset.suffix });
      const syntax = compileManualSyntax(settings);
      const text = [1, 2, 3, 4, 5].map((level) => buildManualMarker(settings, level)).join(" ");
      expect(extractManualWeights(text, syntax.regex)).toEqual([1, 2, 3, 4, 5]);
    }
  });
});
