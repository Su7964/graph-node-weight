import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type GraphNodeWeightPlugin from "../main";
import { WEIGHT_PALETTE, WEIGHT_TIER_HINTS, tierForManualLevel } from "./colors";
import { extractManualWeights } from "./markdown";
import {
  buildManualMarker,
  canInsertManualMarkers,
  DEFAULT_PREFIX,
  DEFAULT_REGEX_SOURCE,
  DEFAULT_SETTINGS,
  DEFAULT_SUFFIX,
  DUPLICATE_STRATEGY_OPTIONS,
  LIMITS,
  SYNTAX_PRESETS,
  type DuplicateStrategy,
  type SyntaxPreset,
} from "./settings";

const LEVEL_HINTS = ["最低", "较低", "中性", "较高", "最高"] as const;

export class GraphNodeWeightSettingTab extends PluginSettingTab {
  private statusEl: HTMLElement | null = null;
  private syntaxInfoEl: HTMLElement | null = null;
  private syntaxErrorEl: HTMLElement | null = null;
  private syntaxWarningEl: HTMLElement | null = null;
  private readonly onStatus = (): void => this.renderStatus();

  constructor(
    app: App,
    private readonly plugin: GraphNodeWeightPlugin,
  ) {
    super(app, plugin);
  }

  override display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("gnw-settings");

    this.statusEl = containerEl.createDiv({ cls: "gnw-status" });
    this.renderStatus();
    this.plugin.statusListener = this.onStatus;

    containerEl.createEl("p", {
      cls: "gnw-intro",
      text:
        "根据反向链接数量（自动权重）与笔记里的 1–5 级标记（手动权重）给图谱节点着色，由低到高为 白 → 蓝 → 紫 → 粉 → 红。" +
        "综合权重分 = 自动分 + 手动分（0–1），按 5 等分决定颜色档位；不修改节点大小，也不改动任何笔记内容。",
    });

    this.renderGeneralSection(containerEl);
    this.renderPaletteSection(containerEl);
    this.renderAutoSection(containerEl);
    this.renderManualSection(containerEl);
    this.renderMaintenanceSection(containerEl);

    containerEl.createEl("p", {
      cls: "gnw-privacy",
      text: "所有计算均在本地完成；插件不发起网络请求，也不会修改任何笔记内容。",
    });
  }

  override hide(): void {
    if (this.plugin.statusListener === this.onStatus) this.plugin.statusListener = null;
    this.statusEl = null;
    this.syntaxInfoEl = null;
    this.syntaxErrorEl = null;
    this.syntaxWarningEl = null;
  }

  // ------------------------------------------------------------------ sections

  private renderGeneralSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("常规").setHeading();

    new Setting(containerEl)
      .setName("启用节点颜色调整")
      .setDesc("总开关。关闭后立即恢复 Obsidian 原生节点颜色；重新开启后自动接管当前图谱。")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.enabled).onChange(async (value) => {
          await this.plugin.updateSettings((draft) => {
            draft.enabled = value;
          });
        }),
      );
  }

  private renderPaletteSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("颜色档位（由低到高）").setHeading();

    const palette = containerEl.createDiv({ cls: "gnw-palette" });
    WEIGHT_PALETTE.forEach((entry, index) => {
      const tier = palette.createDiv({ cls: "gnw-palette-item" });
      const swatch = tier.createDiv({ cls: "gnw-palette-swatch" });
      swatch.style.backgroundColor = entry.hex;
      tier.createDiv({ cls: "gnw-palette-name", text: `${entry.name} · 手动 ${index + 1} 级` });
      tier.createDiv({ cls: "gnw-palette-hex", text: entry.hex });
      tier.createDiv({ cls: "gnw-palette-hint", text: WEIGHT_TIER_HINTS[index] });
    });

    containerEl.createEl("p", {
      cls: "gnw-palette-note",
      text:
        "默认强度 0.60 时，仅靠反向链接：0–1 条 → 白，2–5 条 → 蓝，6–15 条 → 紫，16 条及以上 → 粉；" +
        "红色需要手动 5 级，或 3 级以上标记再叠加一定数量的引用。悬停高亮、标签、未解析链接、附件与局部图谱中心节点保持原生颜色。",
    });
    containerEl.createEl("p", {
      cls: "gnw-palette-note",
      text: "提示：白色节点在浅色主题的白色图谱背景上对比度较低，建议使用深色主题查看；分组颜色在插件启用时会被权重颜色覆盖。",
    });
  }

  private renderAutoSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("自动权重（反向链接）").setHeading();
    const settings = this.plugin.settings;

    new Setting(containerEl)
      .setName("启用自动权重")
      .setDesc("按其他笔记通过内部链接（[[...]]、嵌入、带别名或标题的链接）引用本笔记的次数提升颜色；来自自身的链接不计入。")
      .addToggle((toggle) =>
        toggle.setValue(settings.autoEnabled).onChange(async (value) => {
          await this.plugin.updateSettings((draft) => {
            draft.autoEnabled = value;
          });
        }),
      );

    const limits = LIMITS.autoStrength;
    new Setting(containerEl)
      .setName(`自动权重强度（默认 ${DEFAULT_SETTINGS.autoStrength.toFixed(2)}）`)
      .setDesc(
        "自动分 = 强度 × min(1, log₂(1 + 反向链接数) ÷ log₂(17))，与手动分相加后决定颜色。" +
          "默认 0.60 时：1 条引用约 0.15，4 条约 0.34，16 条及以上封顶 0.60（最高到粉色档）；设为 0 等同于关闭自动权重。",
      )
      .addSlider((slider) =>
        slider
          .setLimits(limits.min, limits.max, limits.step)
          .setValue(settings.autoStrength)
          .setDynamicTooltip()
          .onChange(async (value) => {
            await this.plugin.updateSettings((draft) => {
              draft.autoStrength = value;
            });
          }),
      );
  }

  private renderManualSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("手动权重（1–5 级标记）").setHeading();
    const settings = this.plugin.settings;

    new Setting(containerEl)
      .setName("启用手动权重")
      .setDesc("读取笔记正文中的手动标记；关闭后忽略所有标记，手动分恒为 0，但不会改动笔记内容。")
      .addToggle((toggle) =>
        toggle.setValue(settings.manualEnabled).onChange(async (value) => {
          await this.plugin.updateSettings((draft) => {
            draft.manualEnabled = value;
          });
        }),
      );

    new Setting(containerEl)
      .setName("同一笔记出现多个标记时")
      .setDesc("默认取最高等级（5 > 4 > 3 > 2 > 1）；也可改为取最低、最先出现或最后出现的标记。")
      .addDropdown((dropdown) => {
        for (const [value, label] of Object.entries(DUPLICATE_STRATEGY_OPTIONS)) {
          dropdown.addOption(value, label);
        }
        dropdown.setValue(settings.duplicateStrategy).onChange(async (value) => {
          await this.plugin.updateSettings(
            (draft) => {
              draft.duplicateStrategy = value as DuplicateStrategy;
            },
            { invalidateManual: true },
          );
          this.renderSyntaxInfo();
        });
      });

    new Setting(containerEl)
      .setName("语法预设")
      .setDesc("选择预设会填入下面前缀/后缀并清空自定义正则；之后仍可手动修改。双方括号预设会被 Obsidian 当作内部链接，建议优先使用默认的注释语法。")
      .addDropdown((dropdown) => {
        for (const [value, info] of Object.entries(SYNTAX_PRESETS)) {
          dropdown.addOption(value, info.label);
        }
        dropdown.setValue(settings.syntaxPreset).onChange(async (value) => {
          const preset = value as SyntaxPreset;
          await this.plugin.updateSettings(
            (draft) => {
              draft.syntaxPreset = preset;
              if (preset !== "custom") {
                const info = SYNTAX_PRESETS[preset];
                draft.manualPrefix = info.prefix;
                draft.manualSuffix = info.suffix;
                draft.customRegex = "";
              }
            },
            { invalidateManual: true },
          );
          this.display();
        });
      });

    new Setting(containerEl)
      .setName("标记前缀")
      .setDesc(`写在等级数字前面的文本，默认 ${DEFAULT_PREFIX}。它也决定输入补全与“插入手动权重标记”命令生成的内容。`)
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_PREFIX)
          .setValue(settings.manualPrefix)
          .onChange(async (value) => {
            await this.plugin.updateSettings(
              (draft) => {
                draft.manualPrefix = value;
              },
              { invalidateManual: true },
            );
            this.renderSyntaxInfo();
          }),
      );

    new Setting(containerEl)
      .setName("标记后缀")
      .setDesc(`写在等级数字后面的文本，默认 ${DEFAULT_SUFFIX}。前缀与后缀不能同时为空（除非使用自定义正则，但此时无法自动补全标记）。`)
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_SUFFIX)
          .setValue(settings.manualSuffix)
          .onChange(async (value) => {
            await this.plugin.updateSettings(
              (draft) => {
                draft.manualSuffix = value;
              },
              { invalidateManual: true },
            );
            this.renderSyntaxInfo();
          }),
      );

    new Setting(containerEl)
      .setName("自定义正则（高级）")
      .setDesc(
        `留空时由前缀和后缀自动生成规则（默认 ${DEFAULT_REGEX_SOURCE}）。填写后优先使用自定义正则，至少包含一个返回 1–5 的捕获组；` +
          "编译标志固定为 gm。自动补全仍按“前缀+数字+后缀”生成，请让自定义正则能匹配这种标记。",
      )
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_REGEX_SOURCE)
          .setValue(settings.customRegex)
          .onChange(async (value) => {
            await this.plugin.updateSettings(
              (draft) => {
                draft.customRegex = value;
              },
              { invalidateManual: true },
            );
            this.renderSyntaxInfo();
          }),
      );

    this.syntaxInfoEl = containerEl.createDiv({ cls: "gnw-syntax-info" });
    this.syntaxErrorEl = containerEl.createDiv({ cls: "gnw-field-error" });
    this.syntaxWarningEl = containerEl.createDiv({ cls: "gnw-field-warning" });

    new Setting(containerEl)
      .setName("输入时自动补全")
      .setDesc("在编辑器中输入完整前缀（默认 %%weight:）时弹出 1–5 级候选；选择后补全为完整标记，例如 %%weight:5%%。继续输入 1–5 可筛选对应等级，回车确认。")
      .addToggle((toggle) =>
        toggle.setValue(settings.autocompleteEnabled).onChange(async (value) => {
          await this.plugin.updateSettings((draft) => {
            draft.autocompleteEnabled = value;
          });
        }),
      );

    const help = containerEl.createDiv({ cls: "gnw-syntax-help" });
    help.createEl("p", {
      text: "默认标记写法与对应颜色（写在正文任意位置，建议单独一行）：",
    });
    const list = help.createEl("ul");
    for (let level = 5; level >= 1; level--) {
      const item = list.createEl("li");
      item.createEl("code", { text: `%%weight:${level}%%` });
      const tier = tierForManualLevel(level);
      const dot = item.createSpan({ cls: "gnw-inline-swatch" });
      dot.style.backgroundColor = tier.hex;
      item.appendText(` → 等级 ${level}（${LEVEL_HINTS[level - 1]}）→ 颜色：${tier.name} 色`);
    }
    help.createEl("p", {
      cls: "gnw-hint",
      text: "默认使用 Obsidian 注释语法，阅读视图不会显示；代码块、行内代码、URL 与 YAML frontmatter 中的标记不会被识别。",
    });

    this.renderSyntaxInfo();
  }

  private renderMaintenanceSection(containerEl: HTMLElement): void {
    new Setting(containerEl).setName("维护").setHeading();

    new Setting(containerEl)
      .setName("刷新图谱节点颜色")
      .setDesc("重新读取反向链接索引，并重新解析可见笔记中的手动标记。")
      .addButton((button) =>
        button.setButtonText("立即刷新").onClick(() => {
          this.plugin.refreshGraph(true);
        }),
      );

    new Setting(containerEl)
      .setName("恢复默认设置")
      .setDesc("恢复默认开关、自动权重强度、1–5 级语法；不会修改笔记内容。")
      .addButton((button) =>
        button
          .setButtonText("恢复默认")
          .setWarning()
          .onClick(async () => {
            await this.plugin.resetToDefaults();
            new Notice("Graph Node Weight：已恢复默认设置。");
            this.display();
          }),
      );
  }

  // ----------------------------------------------------------------- feedback

  private renderStatus(): void {
    const el = this.statusEl;
    if (!el) return;

    const status = this.plugin.getPatchStatus();
    el.empty();
    el.removeClass("is-ok", "is-warning", "is-idle");

    if (status.attachedRenderers === 0) {
      el.addClass("is-idle");
      el.createSpan({ cls: "gnw-status-dot" });
      el.createSpan({ text: "尚未检测到图谱视图。打开全局图谱或局部图谱后会自动接管节点颜色。" });
      return;
    }

    if (status.patchedNodes === 0) {
      el.addClass("is-warning");
      el.createSpan({ cls: "gnw-status-dot" });
      el.createSpan({
        text: "已检测到图谱视图，但当前 Obsidian 没有可写的节点 getFillColor 接口；已安全退回原生节点颜色，不会影响图谱使用。",
      });
      return;
    }

    el.addClass("is-ok");
    el.createSpan({ cls: "gnw-status-dot" });
    let text = `已接管 ${status.attachedRenderers} 个图谱视图，共 ${status.patchedNodes} 个节点。`;
    if (status.skippedNodes > 0) {
      text += ` 另有 ${status.skippedNodes} 个节点未接管，继续使用原生颜色。`;
    }
    if (status.lastProblem) {
      text += ` 最近问题：${status.lastProblem}`;
    }
    el.createSpan({ text });
  }

  private renderSyntaxInfo(): void {
    const { syntaxInfoEl, syntaxErrorEl, syntaxWarningEl } = this;
    if (!syntaxInfoEl || !syntaxErrorEl || !syntaxWarningEl) return;

    const syntax = this.plugin.getCompiledSyntax();
    const settings = this.plugin.settings;

    syntaxInfoEl.empty();
    syntaxInfoEl.createSpan({ text: "当前生效正则：" });
    syntaxInfoEl.createEl("code", { text: `/${syntax.source}/gm` });
    if (syntax.custom) syntaxInfoEl.createSpan({ text: "（自定义）" });

    syntaxErrorEl.setText(syntax.error ?? "");
    syntaxErrorEl.style.display = syntax.error ? "" : "none";

    let warning = "";
    if (canInsertManualMarkers(settings) && settings.manualPrefix.length > 0) {
      const sample = buildManualMarker(settings, 5);
      try {
        const probe = new RegExp(syntax.regex.source, syntax.regex.flags.includes("g") ? syntax.regex.flags : `${syntax.regex.flags}g`);
        const recognized = extractManualWeights(sample, probe).includes(5);
        if (!recognized) {
          warning =
            `注意：自动补全和插入命令生成的标记（例如 ${sample}）不符合当前生效正则，插入后不会被计入权重。` +
            "请调整前缀/后缀，或让自定义正则匹配“前缀 + 1~5 + 后缀”。";
        }
      } catch (error) {
        warning = `无法验证示例标记：${error instanceof Error ? error.message : String(error)}`;
      }
    }

    syntaxWarningEl.setText(warning);
    syntaxWarningEl.style.display = warning ? "" : "none";
  }
}
