import { describe, expect, it } from "vitest";
import { extractManualWeights, maskIgnoredRegions, parseManualWeight, selectManualLevel } from "../src/markdown";
import {
  buildGeneratedSource,
  compileManualSyntax,
  DEFAULT_SETTINGS,
  escapeRegex,
  normalizeSettings,
  type DuplicateStrategy,
} from "../src/settings";

const defaultSyntax = compileManualSyntax(normalizeSettings(DEFAULT_SETTINGS));

function weights(text: string): number[] {
  return extractManualWeights(text, defaultSyntax.regex);
}

function parse(text: string, strategy: DuplicateStrategy = "max"): number | null {
  return parseManualWeight(text, defaultSyntax.regex, strategy);
}

describe("default manual weight syntax %%weight:N%%", () => {
  it("extracts levels 1..5 in document order", () => {
    const note = "%%weight:1%% a %%weight:2%% b %%weight:3%% c %%weight:4%% d %%weight:5%%";
    expect(weights(note)).toEqual([1, 2, 3, 4, 5]);
    expect(parse(note)).toBe(5);
  });

  it("tolerates spaces and tabs around the digit, but not newlines", () => {
    expect(weights("A %%weight:   4  %% B %%weight:\t2\t%%")).toEqual([4, 2]);
    expect(weights("%%weight:\n5%%")).toEqual([]);
  });

  it("ignores out-of-range, non-integer and malformed markers", () => {
    const note = [
      "%%weight:0%%",
      "%%weight:6%%",
      "%%weight:10%%",
      "%%weight:5.0%%",
      "%%weight:a%%",
      "%%weight:%%",
      "%%weight：5%%", // full-width colon is not the configured ASCII colon
      "%%Weight:5%%", // case-sensitive
      "%%weight:5%%%",
    ].join(" ");
    expect(weights(note)).toEqual([]);
  });

  it("supports every duplicate strategy", () => {
    const note = "%%weight:2%% %%weight:5%% %%weight:3%%";
    expect(parse(note, "max")).toBe(5);
    expect(parse(note, "min")).toBe(2);
    expect(parse(note, "first")).toBe(2);
    expect(parse(note, "last")).toBe(3);
    expect(parse("no markers here", "max")).toBeNull();
    expect(selectManualLevel([], "max")).toBeNull();
  });
});

describe("ignored regions", () => {
  it("ignores markers in YAML frontmatter closed by --- or ...", () => {
    const note = [
      "---",
      "title: %%weight:5%%",
      "weight: 4",
      "cssclasses: [\"%%weight:4%%\"]",
      "---",
      "正文 %%weight:2%%",
    ].join("\n");
    expect(weights(note)).toEqual([2]);

    const dots = ["---", "x: %%weight:5%%", "...", "正文 %%weight:1%%"].join("\n");
    expect(weights(dots)).toEqual([1]);
  });

  it("handles BOM and CRLF frontmatter", () => {
    const note = "\uFEFF---\r\ntitle: %%weight:5%%\r\n---\r\n%%weight:3%%\r\n";
    expect(weights(note)).toEqual([3]);
  });

  it("does not treat an unclosed leading --- as frontmatter", () => {
    expect(weights("---\n%%weight:3%%\n")).toEqual([3]);
  });

  it("only treats --- at the very top as frontmatter", () => {
    const note = "intro\n---\n%%weight:4%%\n---\n";
    expect(weights(note)).toEqual([4]);
  });

  it("ignores fenced code blocks opened by backticks or tildes", () => {
    const backticks = ["before %%weight:1%%", "```md", "%%weight:5%%", "```", "%%weight:2%%"].join("\n");
    expect(weights(backticks)).toEqual([1, 2]);

    const tildes = ["~~~js", "%%weight:5%%", "~~~", "%%weight:3%%"].join("\n");
    expect(weights(tildes)).toEqual([3]);
  });

  it("requires a closing fence of the same character and at least the same length", () => {
    const note = [
      "````md",
      "%%weight:5%%",
      "```",
      "%%weight:4%%",
      "~~~~",
      "%%weight:3%%",
      "````",
      "%%weight:2%%",
    ].join("\n");
    expect(weights(note)).toEqual([2]);
  });

  it("keeps masking an unclosed fence to the end of the note", () => {
    expect(weights("```\n%%weight:5%%\n%%weight:4%%")).toEqual([]);
  });

  it("ignores a marker inside a top-level fence even when a line starts with >", () => {
    const note = ["```", "> ```", "%%weight:4%%", "```", "%%weight:1%%"].join("\n");
    expect(weights(note)).toEqual([1]);
  });

  it("handles fences inside blockquotes and list items", () => {
    const quoted = ["> ```md", "> %%weight:5%%", "> ```", "%%weight:2%%"].join("\n");
    expect(weights(quoted)).toEqual([2]);

    const list = ["- item", "  ```md", "  %%weight:5%%", "  ```", "%%weight:3%%"].join("\n");
    expect(weights(list)).toEqual([3]);

    const nestedQuotedList = ["> - ```md", ">   %%weight:5%%", ">   ```", "%%weight:1%%"].join("\n");
    expect(weights(nestedQuotedList)).toEqual([1]);
  });

  it("ends a blockquote's fence when the blockquote ends", () => {
    const note = ["> ```md", "> %%weight:5%%", "%%weight:3%%"].join("\n");
    expect(weights(note)).toEqual([3]);
  });

  it("ignores inline code spans closed by exact backtick runs", () => {
    expect(weights("`%%weight:5%%` %%weight:2%% ``%%weight:4%%``")).toEqual([2]);

    const withInnerTicks = "``a ` %%weight:5%% ` b`` %%weight:3%%";
    expect(weights(withInnerTicks)).toEqual([3]);
  });

  it("treats an unclosed backtick as literal text", () => {
    expect(weights("`unclosed %%weight:3%%")).toEqual([3]);
  });

  it("masks inline code across a single line break but not across a blank line", () => {
    expect(weights("`code\n%%weight:5%%` %%weight:2%%")).toEqual([2]);
    expect(weights("`code\n\n%%weight:3%%`")).toEqual([3]);
  });

  it("ignores bare URLs, autolinks, wikilink-style URIs and www addresses", () => {
    const note = [
      "https://example.com/%%weight:5%%",
      "<https://example.com/%%weight:5%%>",
      "obsidian://open?file=%%weight:5%%",
      "ftp://example.com/%%weight:5%%",
      "www.example.com/%%weight:5%%",
      "mailto:user@example.com?subject=%%weight:5%%",
      "mailto:user@example.com?subject=%%weight%3A5%%",
    ].join("\n");
    expect(weights(note)).toEqual([]);
  });

  it("does not swallow a marker separated from a URL by punctuation or whitespace", () => {
    expect(weights("见 https://example.com，%%weight:4%%")).toEqual([4]);
    expect(weights("See https://example.com. %%weight:4%%")).toEqual([4]);
    expect(weights("(https://example.com) %%weight:3%%")).toEqual([3]);
    expect(weights("https://en.wikipedia.org/wiki/Foo_(bar) %%weight:2%%")).toEqual([2]);
  });

  it("masks only the destination of Markdown inline links, not their visible label", () => {
    expect(weights("[link](https://example.com/%%weight:5%%)")).toEqual([]);
    expect(weights("[link](folder/%%weight:5%%.md)")).toEqual([]);
    expect(weights("[%%weight:4%%](folder/note.md) %%weight:1%%")).toEqual([4, 1]);
    expect(weights("![alt](assets/%%weight:5%%.png) %%weight:2%%")).toEqual([2]);
  });

  it("masks reference-style link definitions", () => {
    expect(weights("[ref]: https://example.com/%%weight:5%%\n[rel]: ./%%weight:5%%.md\n%%weight:1%%")).toEqual([1]);
  });

  it("keeps markers in ordinary prose, callouts, headings and blockquotes", () => {
    const note = ["# 标题 %%weight:1%%", "> [!note] 标注 %%weight:2%%", "普通段落 %%weight:3%%"].join("\n");
    expect(weights(note)).toEqual([1, 2, 3]);
  });

  it("preserves string length and line endings while masking", () => {
    const note = "---\r\na: 1\r\n---\r\n`code`\r\nhttps://example.com\r\n```\n%%weight:5%%\n```\r\nend";
    const masked = maskIgnoredRegions(note);
    expect(masked.length).toBe(note.length);
    expect(masked.match(/\n/g)?.length).toBe(note.match(/\n/g)?.length);
    expect(masked.match(/\r/g)?.length).toBe(note.match(/\r/g)?.length);
    expect(masked).not.toContain("weight:5");
    expect(masked.endsWith("end")).toBe(true);
  });
});

describe("custom prefix/suffix and regex", () => {
  it("supports generated rules for arbitrary prefix/suffix with regex metacharacters", () => {
    const bracket = compileManualSyntax(
      normalizeSettings({ ...DEFAULT_SETTINGS, manualPrefix: "[[weight:", manualSuffix: "]]", syntaxPreset: "bracket" }),
    );
    expect(bracket.error).toBeNull();
    expect(bracket.source).toBe(buildGeneratedSource("[[weight:", "]]"));
    expect(extractManualWeights("[[weight:5]] and %%weight:2%% and [[weight:1]]", bracket.regex)).toEqual([5, 1]);

    const weird = compileManualSyntax(
      normalizeSettings({ ...DEFAULT_SETTINGS, manualPrefix: "{{w+", manualSuffix: "}}" }),
    );
    expect(extractManualWeights("{{w+5}} {{w+2}}", weird.regex)).toEqual([5, 2]);
  });

  it("uses a valid custom regex with a capture group for 1..5", () => {
    const settings = normalizeSettings({
      ...DEFAULT_SETTINGS,
      manualPrefix: "{{w:",
      manualSuffix: "}}",
      customRegex: String.raw`\{\{w:\s*([1-5])\s*\}\}`,
      syntaxPreset: "custom",
    });
    const syntax = compileManualSyntax(settings);
    expect(syntax.error).toBeNull();
    expect(syntax.custom).toBe(true);
    expect(syntax.usedFallback).toBe(false);
    expect(extractManualWeights("{{w: 4 }} %%weight:5%% {{w:9}} `{{w:3}}`", syntax.regex)).toEqual([4]);
  });

  it("still only accepts capture values 1..5 from a custom regex", () => {
    const syntax = compileManualSyntax(
      normalizeSettings({ ...DEFAULT_SETTINGS, customRegex: String.raw`\[\[w:(\d+)\]\]` }),
    );
    expect(syntax.error).toBeNull();
    expect(extractManualWeights("[[w:1]] [[w:5]] [[w:6]] [[w:0]] [[w:10]]", syntax.regex)).toEqual([1, 5]);
  });

  it("falls back to the generated/default rule when the custom regex is invalid or has no capture group", () => {
    const invalid = compileManualSyntax(normalizeSettings({ ...DEFAULT_SETTINGS, customRegex: "([" }));
    expect(invalid.error).toContain("自定义正则无效");
    expect(invalid.usedFallback).toBe(true);
    expect(extractManualWeights("x %%weight:4%%", invalid.regex)).toEqual([4]);

    const noGroup = compileManualSyntax(
      normalizeSettings({ ...DEFAULT_SETTINGS, customRegex: String.raw`%%weight:[1-5]%%` }),
    );
    expect(noGroup.error).toContain("捕获组");
    expect(noGroup.usedFallback).toBe(true);
    expect(extractManualWeights("%%weight:3%%", noGroup.regex)).toEqual([3]);
  });

  it("does not throw for empty prefix and suffix, and falls back to %%weight:N%%", () => {
    const empty = compileManualSyntax(normalizeSettings({ ...DEFAULT_SETTINGS, manualPrefix: "", manualSuffix: "" }));
    expect(empty.error).not.toBeNull();
    expect(empty.usedFallback).toBe(true);
    expect(extractManualWeights("%%weight:2%% 5 4", empty.regex)).toEqual([2]);
  });

  it("allows empty prefix/suffix when a valid custom regex is supplied", () => {
    const syntax = compileManualSyntax(
      normalizeSettings({
        ...DEFAULT_SETTINGS,
        manualPrefix: "",
        manualSuffix: "",
        customRegex: String.raw`\{\{w:([1-5])\}\}`,
      }),
    );
    expect(syntax.error).toBeNull();
    expect(syntax.custom).toBe(true);
    expect(extractManualWeights("{{w:5}} 5", syntax.regex)).toEqual([5]);
  });

  it("resets the global regex lastIndex after every extraction", () => {
    const syntax = compileManualSyntax(normalizeSettings(DEFAULT_SETTINGS));
    extractManualWeights("%%weight:5%%", syntax.regex);
    expect(syntax.regex.lastIndex).toBe(0);
    extractManualWeights("%%weight:2%%", syntax.regex);
    expect(syntax.regex.lastIndex).toBe(0);
  });

  it("escapes regex metacharacters in generated prefixes/suffixes", () => {
    expect(escapeRegex("a.b+c(d)[e]{f}^$|\\")).toBe(String.raw`a\.b\+c\(d\)\[e\]\{f\}\^\$\|\\`);
  });
});
