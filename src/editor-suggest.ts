import { EditorSuggest, SuggestModal, type App, type Editor, type EditorPosition, type EditorSuggestContext, type EditorSuggestTriggerInfo, type TFile } from "obsidian";
import type GraphNodeWeightPlugin from "../main";
import { manualProgress, tierForManualLevel } from "./colors";
import { buildManualMarker, canInsertManualMarkers, type GraphNodeWeightSettings } from "./settings";

const LEVEL_HINTS = ["最低", "较低", "中性", "较高", "最高"] as const;

export interface WeightChoice {
  level: number;
  hint: string;
  colorName: string;
  colorHex: string;
  /** Manual share of the colour scale reached by this level alone (0..1). */
  progress: number;
  marker: string;
}

export function buildWeightChoices(settings: GraphNodeWeightSettings): WeightChoice[] {
  return [1, 2, 3, 4, 5].map((level) => {
    const tier = tierForManualLevel(level);
    return {
      level,
      hint: LEVEL_HINTS[level - 1] ?? "",
      colorName: tier.name,
      colorHex: tier.hex,
      progress: manualProgress(level),
      marker: buildManualMarker(settings, level),
    };
  });
}

function renderChoice(choice: WeightChoice, el: HTMLElement): void {
  el.addClass("gnw-suggestion");
  const row = el.createDiv({ cls: "gnw-suggestion-row" });
  const swatch = row.createSpan({ cls: "gnw-suggestion-swatch" });
  swatch.style.backgroundColor = choice.colorHex;
  row.createSpan({ cls: "gnw-suggestion-title", text: `手动权重 ${choice.level} · ${choice.hint}` });
  row.createSpan({ cls: "gnw-suggestion-color", text: `颜色：${choice.colorName}` });
  el.createEl("code", { cls: "gnw-suggestion-marker", text: choice.marker });
}

/**
 * Typing the configured prefix (default %%weight:) opens 1..5 suggestions;
 * choosing one replaces the typed trigger with the complete marker, e.g.
 * %%weight:5%%. Typing a digit before accepting filters to that level, so
 * "%%weight:" + "3" + Enter yields %%weight:3%%.
 */
export class ManualWeightEditorSuggest extends EditorSuggest<WeightChoice> {
  constructor(
    app: App,
    private readonly plugin: GraphNodeWeightPlugin,
  ) {
    super(app);
    this.limit = 5;
  }

  override onTrigger(
    cursor: EditorPosition,
    editor: Editor,
    _file: TFile | null,
  ): EditorSuggestTriggerInfo | null {
    const settings = this.plugin.settings;
    if (
      !settings.enabled ||
      !settings.manualEnabled ||
      !settings.autocompleteEnabled ||
      !canInsertManualMarkers(settings) ||
      settings.manualPrefix.length === 0
    ) {
      return null;
    }

    const line = editor.getLine(cursor.line).slice(0, cursor.ch);
    const prefix = settings.manualPrefix;
    const withoutTrailingSpace = line.replace(/[ \t]+$/, "");

    // Just typed the prefix (optionally followed by spaces): offer all levels.
    if (withoutTrailingSpace.endsWith(prefix)) {
      const startCh = withoutTrailingSpace.length - prefix.length;
      return {
        start: { line: cursor.line, ch: startCh },
        end: cursor,
        query: line.slice(startCh),
      };
    }

    // Prefix + optional spaces + one digit 1..5 (+ spaces): accept completes the suffix.
    // Only needed when a suffix exists; otherwise the marker is already complete and
    // re-triggering would reopen the popup right after insertion.
    if (settings.manualSuffix.length > 0 && /[1-5]$/.test(withoutTrailingSpace)) {
      const digitIndex = withoutTrailingSpace.length - 1;
      const prefixIndex = withoutTrailingSpace.lastIndexOf(prefix, digitIndex);
      if (prefixIndex !== -1) {
        const between = withoutTrailingSpace.slice(prefixIndex + prefix.length, digitIndex);
        if (/^[ \t]*$/.test(between)) {
          return {
            start: { line: cursor.line, ch: prefixIndex },
            end: cursor,
            query: line.slice(prefixIndex),
          };
        }
      }
    }

    return null;
  }

  override getSuggestions(context: EditorSuggestContext): WeightChoice[] {
    const settings = this.plugin.settings;
    const prefix = settings.manualPrefix;
    let remainder = context.query;
    if (prefix.length > 0 && remainder.startsWith(prefix)) remainder = remainder.slice(prefix.length);

    const match = /^[ \t]*([1-5])?[ \t]*$/.exec(remainder);
    if (!match) return [];

    const wanted = match[1] ? Number(match[1]) : null;
    const choices = buildWeightChoices(settings);
    return wanted === null ? choices : choices.filter((choice) => choice.level === wanted);
  }

  override renderSuggestion(value: WeightChoice, el: HTMLElement): void {
    renderChoice(value, el);
  }

  override selectSuggestion(value: WeightChoice, _evt: MouseEvent | KeyboardEvent): void {
    const context = this.context;
    if (!context) return;

    try {
      context.editor.replaceRange(value.marker, context.start, context.end);
      context.editor.setCursor({
        line: context.start.line,
        ch: context.start.ch + value.marker.length,
      });
    } catch (error) {
      console.warn("[Graph Node Weight] Could not insert manual weight marker", error);
    }
    this.close();
  }
}

/** Command-palette picker: choose a level and insert the complete marker at the cursor. */
export class ManualWeightPickerModal extends SuggestModal<WeightChoice> {
  constructor(
    app: App,
    private readonly plugin: GraphNodeWeightPlugin,
    private readonly editor: Editor,
  ) {
    super(app);
    this.limit = 5;
    this.setPlaceholder("选择手动权重等级（1–5）…");
  }

  override getSuggestions(query: string): WeightChoice[] {
    const choices = buildWeightChoices(this.plugin.settings);
    const trimmed = query.trim();
    if (!trimmed) return choices;
    return choices.filter(
      (choice) => String(choice.level) === trimmed || choice.hint.includes(trimmed),
    );
  }

  override renderSuggestion(value: WeightChoice, el: HTMLElement): void {
    renderChoice(value, el);
  }

  override onChooseSuggestion(item: WeightChoice, _evt: MouseEvent | KeyboardEvent): void {
    this.plugin.insertManualMarkerIntoEditor(this.editor, item.marker);
  }
}
