import type { DuplicateStrategy } from "./settings";

// Char-code construction keeps the NUL placeholder out of regex literals.
const MASK = String.fromCharCode(0);

function maskRange(chars: string[], start: number, end: number): void {
  const from = Math.max(0, start);
  const to = Math.min(chars.length, end);
  for (let i = from; i < to; i++) {
    if (chars[i] !== "\n" && chars[i] !== "\r") chars[i] = MASK;
  }
}

/** Mask YAML frontmatter only when it has a closing delimiter; returns end offset or 0. */
function maskFrontmatter(chars: string[], text: string): number {
  let start = 0;
  if (text.charCodeAt(0) === 0xfeff) start = 1;

  const opening = /^---[ \t]*(?:\r?\n|$)/.exec(text.slice(start));
  if (!opening) return 0;

  let lineStart = start + opening[0].length;
  while (lineStart <= text.length) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? text.length : newline;
    const line = text.slice(lineStart, lineEnd).replace(/\r$/, "");
    if (/^(?:---|\.\.\.)[ \t]*$/.test(line)) {
      const end = newline === -1 ? text.length : newline + 1;
      maskRange(chars, 0, end);
      return end;
    }
    if (newline === -1) break;
    lineStart = newline + 1;
  }
  return 0;
}

interface QuoteSplit {
  depth: number;
  rest: string;
}

/** Split leading Markdown blockquote markers (`>`, `> >`, ...) from a line. */
function splitBlockquote(line: string): QuoteSplit {
  let rest = line;
  let depth = 0;
  for (;;) {
    const match = /^[ \t]{0,3}>[ \t]?/.exec(rest);
    if (!match) break;
    depth += 1;
    rest = rest.slice(match[0].length);
  }
  return { depth, rest };
}

interface Fence {
  char: "`" | "~";
  length: number;
  quoteDepth: number;
}

/**
 * Detect a fenced-code opener, including fences nested in blockquotes or list
 * items. Indentation is tolerated liberally because misclassifying code as
 * normal text is worse than over-masking in those containers.
 */
function parseFenceOpener(line: string): Fence | null {
  const quoted = splitBlockquote(line);
  let rest = quoted.rest.replace(/^[ \t]+/, "");
  const bullet = /^(?:[-+*]|\d{1,9}[.)])[ \t]+/.exec(rest);
  if (bullet) rest = rest.slice(bullet[0].length).replace(/^[ \t]+/, "");

  const match = /^(`{3,}|~{3,})(.*)$/.exec(rest);
  if (!match) return null;
  const marker = match[1];
  const info = match[2];
  // CommonMark: the info string of a backtick fence may not contain a backtick.
  if (marker[0] === "`" && info.includes("`")) return null;

  return {
    char: marker[0] as "`" | "~",
    length: marker.length,
    quoteDepth: quoted.depth,
  };
}

type FenceLineKind = "inside" | "closed" | "quote-ended";

function classifyFenceLine(line: string, fence: Fence): FenceLineKind {
  let candidate = line;

  if (fence.quoteDepth > 0) {
    const quoted = splitBlockquote(line);
    if (quoted.depth < fence.quoteDepth) return "quote-ended";
    if (quoted.depth > fence.quoteDepth) return "inside";
    candidate = quoted.rest;
  }

  const stripped = candidate.replace(/^[ \t]+/, "");
  const match = /^(`{3,}|~{3,})[ \t]*$/.exec(stripped);
  if (match && match[1][0] === fence.char && match[1].length >= fence.length) return "closed";
  return "inside";
}

/** Mask frontmatter and fenced code blocks. Returns false for normal lines. */
function maskBlocks(chars: string[], text: string): void {
  maskFrontmatter(chars, text);

  const length = text.length;
  let fence: Fence | null = null;
  let position = 0;

  while (position < length) {
    const newline = text.indexOf("\n", position);
    const next = newline === -1 ? length : newline + 1;
    const rawLine = text.slice(position, newline === -1 ? length : newline);
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

    // Already masked as YAML frontmatter.
    if (chars[position] === MASK) {
      position = next;
      continue;
    }

    if (fence) {
      const kind = classifyFenceLine(line, fence);
      if (kind === "inside") {
        maskRange(chars, position, next);
        position = next;
        continue;
      }
      if (kind === "closed") {
        maskRange(chars, position, next);
        fence = null;
        position = next;
        continue;
      }
      // A blockquote ended, so its fenced block ended too. Reprocess this line.
      fence = null;
    }

    const opener = parseFenceOpener(line);
    if (opener) {
      fence = opener;
      maskRange(chars, position, next);
    }
    position = next;
  }
}

function isBlankLineAfter(chars: string[], newlineIndex: number): boolean {
  let cursor = newlineIndex + 1;
  while (cursor < chars.length && (chars[cursor] === " " || chars[cursor] === "\t" || chars[cursor] === "\r")) {
    cursor += 1;
  }
  return chars[cursor] === "\n";
}

/**
 * Mask inline code spans (backtick runs of N closed by an exact run of N).
 * Unclosed backticks are literal text, so markers after them remain visible.
 */
function maskInlineCode(chars: string[]): void {
  const length = chars.length;
  let cursor = 0;

  while (cursor < length) {
    if (chars[cursor] !== "`") {
      cursor += 1;
      continue;
    }

    let runLength = 1;
    while (cursor + runLength < length && chars[cursor + runLength] === "`") runLength += 1;

    let probe = cursor + runLength;
    let closingEnd = -1;

    while (probe < length) {
      const char = chars[probe];
      if (char === MASK) break;

      if (char === "\n" && isBlankLineAfter(chars, probe)) break;

      if (char === "`") {
        let probeRun = 1;
        while (probe + probeRun < length && chars[probe + probeRun] === "`") probeRun += 1;
        if (probeRun === runLength) {
          closingEnd = probe + probeRun;
          break;
        }
        probe += probeRun;
        continue;
      }
      probe += 1;
    }

    if (closingEnd !== -1) {
      maskRange(chars, cursor, closingEnd);
      cursor = closingEnd;
    } else {
      cursor += runLength;
    }
  }
}

const URL_TAIL = `[^\\s<>"'\`${MASK}，。；：！？、）】》」』]+`;
const URL_SCHEME_RE = new RegExp(`\\b[a-z][a-z0-9+.-]{1,15}://${URL_TAIL}`, "gi");
const WWW_RE = new RegExp(`\\bwww\\.${URL_TAIL}`, "gi");
const MAILTO_RE = new RegExp(`\\bmailto:${URL_TAIL}`, "gi");
const EMAIL_RE = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi;
const MD_LINK_DEST_RE = /\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
const REF_DEF_RE = /^[ \t]{0,3}\[[^\]\r\n]+\]:[ \t]*(?:<([^>\r\n]+)>|(\S+))/gm;

/** Trim sentence punctuation that commonly follows a bare URL. */
function trimUrlEnd(text: string, start: number, end: number): number {
  let result = end;
  while (result > start) {
    const last = text[result - 1];
    if (/[.,;:!?]/.test(last)) {
      result -= 1;
      continue;
    }
    if (last === ")" || last === "]") {
      const open = last === ")" ? "(" : "[";
      let opens = 0;
      let closes = 0;
      for (let i = start; i < result; i++) {
        if (text[i] === open) opens += 1;
        else if (text[i] === last) closes += 1;
      }
      if (closes > opens) {
        result -= 1;
        continue;
      }
    }
    break;
  }
  return result;
}

function maskRegexMatches(chars: string[], text: string, regex: RegExp, trimUrls: boolean): void {
  regex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match[0].length === 0) {
      regex.lastIndex += 1;
      continue;
    }
    const start = match.index;
    const end = trimUrls ? trimUrlEnd(text, start, match.index + match[0].length) : match.index + match[0].length;
    maskRange(chars, start, end);
  }
  regex.lastIndex = 0;
}

/** Mask URLs, bare e-mail addresses and Markdown link destinations. */
function maskUrls(chars: string[]): void {
  let working = chars.join("");
  maskRegexMatches(chars, working, URL_SCHEME_RE, true);
  maskRegexMatches(chars, working, WWW_RE, true);
  maskRegexMatches(chars, working, MAILTO_RE, true);
  maskRegexMatches(chars, working, EMAIL_RE, false);

  // Markdown inline link/image destinations, e.g. [text](folder/note.md "title").
  working = chars.join("");
  MD_LINK_DEST_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MD_LINK_DEST_RE.exec(working)) !== null) {
    const destination = match[1];
    if (!destination) continue;
    const offset = match.index + match[0].indexOf(destination);
    maskRange(chars, offset, offset + destination.length);
  }

  // Reference-style definitions: [label]: destination
  working = chars.join("");
  REF_DEF_RE.lastIndex = 0;
  while ((match = REF_DEF_RE.exec(working)) !== null) {
    const destination = match[1] ?? match[2];
    if (!destination) continue;
    const offset = match.index + match[0].lastIndexOf(destination);
    maskRange(chars, offset, offset + destination.length);
  }
}

/**
 * Replace YAML frontmatter, fenced code blocks, inline code, URLs and email
 * addresses with spaces while preserving string length and line endings.
 * Manual weight markers are only recognized in the remaining visible text.
 */
export function maskIgnoredRegions(text: string): string {
  if (!text) return "";
  const chars = text.split("");
  maskBlocks(chars, text);
  maskInlineCode(chars);
  maskUrls(chars);
  return chars.join("").split(MASK).join(" ");
}

function toLevel(raw: string | undefined): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^[1-5]$/.test(trimmed)) return null;
  return Number(trimmed);
}

/**
 * Extract manual levels (1..5) from visible note text in document order.
 * The regex is reused and its lastIndex is always reset. A match contributes
 * its first capture group that parses as 1..5 (or the whole match for a
 * group-less regex such as /5/g in direct helper usage).
 */
/**
 * Guard against malformed delimiter runs such as `%%weight:5%%%` (one extra `%`)
 * or `%%%weight:5%%`. When a match starts and ends with the same non-word
 * delimiter character, an odd run of that character touching the match means
 * the delimiters are unbalanced. An even run (e.g. two adjacent `%%weight:1%%%%weight:2%%`
 * markers) is allowed because it belongs to the neighbouring marker.
 */
function hasBalancedDelimiters(masked: string, start: number, text: string): boolean {
  if (text.length < 2) return true;
  const delimiter = text[0];
  if (text[text.length - 1] !== delimiter || /\w/.test(delimiter)) return true;

  let before = 0;
  for (let i = start - 1; i >= 0 && masked[i] === delimiter; i--) before++;
  let after = 0;
  for (let i = start + text.length; i < masked.length && masked[i] === delimiter; i++) after++;
  return before % 2 === 0 && after % 2 === 0;
}

export function extractManualWeights(text: string, regex: RegExp): number[] {
  const weights: number[] = [];
  if (!text || typeof regex.test !== "function") return weights;

  const masked = maskIgnoredRegions(text);
  const limit = Math.min(1_000_000, masked.length * 2 + 16);
  let scanned = 0;

  regex.lastIndex = 0;
  try {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(masked)) !== null) {
      let level: number | null = null;
      if (hasBalancedDelimiters(masked, match.index, match[0])) {
        for (let group = 1; group < match.length; group++) {
          const parsed = toLevel(match[group]);
          if (parsed !== null) {
            level = parsed;
            break;
          }
        }
        if (level === null && match.length === 1) level = toLevel(match[0]);
      }
      if (level !== null) weights.push(level);

      if (match[0].length === 0) {
        regex.lastIndex += 1;
        if (regex.lastIndex > masked.length) break;
      }
      scanned += 1;
      if (scanned > limit) break;
    }
  } catch {
    // A broken caller-supplied regex must never break reading/rendering.
  } finally {
    regex.lastIndex = 0;
  }

  return weights;
}

/** Choose one level from all markers in a note according to the duplicate strategy. */
export function selectManualLevel(weights: readonly number[], strategy: DuplicateStrategy): number | null {
  if (weights.length === 0) return null;
  switch (strategy) {
    case "min":
      return Math.min(...weights);
    case "first":
      return weights[0];
    case "last":
      return weights[weights.length - 1];
    case "max":
    default:
      return Math.max(...weights);
  }
}

/** Full parse for one note: mask ignored regions, extract markers, resolve duplicates. */
export function parseManualWeight(text: string, regex: RegExp, strategy: DuplicateStrategy): number | null {
  return selectManualLevel(extractManualWeights(text, regex), strategy);
}
