import { MarkdownView, Notice, Plugin, type Editor, type WorkspaceLeaf } from "obsidian";
import { ManualWeightEditorSuggest, ManualWeightPickerModal } from "./src/editor-suggest";
import { GraphPatchManager, type GraphRendererLike, type PatchStatus } from "./src/graph-patch";
import {
  canInsertManualMarkers,
  DEFAULT_SETTINGS,
  normalizeSettings,
  type CompiledManualSyntax,
  type GraphNodeWeightSettings,
  type ManualMultipliers,
} from "./src/settings";
import { GraphNodeWeightSettingTab } from "./src/settings-tab";
import { WeightService } from "./src/weights";

const GRAPH_VIEW_TYPES = ["graph", "localgraph"] as const;

export default class GraphNodeWeightPlugin extends Plugin {
  override settings: GraphNodeWeightSettings = normalizeSettings(DEFAULT_SETTINGS);

  /** Set by the open settings tab so compatibility status can refresh live. */
  statusListener: (() => void) | null = null;

  private service!: WeightService;
  private patchManager!: GraphPatchManager;
  private layoutReady = false;
  private disposed = false;
  private noticeShownForProblem = false;
  private recomputeTimer: number | null = null;
  private redrawTimer: number | null = null;
  private saveChain: Promise<void> = Promise.resolve();

  override async onload(): Promise<void> {
    await this.loadSettings();

    this.service = new WeightService(this.app, () => this.settings, {
      onManualReady: () => {
        if (this.disposed) return;
        // Batch the redraws caused by many lazy reads settling around the same time.
        this.scheduleRedraw(50);
        this.refreshStatus();
      },
      onReadError: (path, error) => {
        console.debug(`[Graph Node Weight] Could not read manual weight from ${path}`, error);
      },
    });

    this.patchManager = new GraphPatchManager({
      getConfig: () => this.settings,
      resolver: this.service,
      onProblem: (problem) => {
        console.warn(`[Graph Node Weight] ${problem.message}`, problem.error ?? "");
        if (!this.noticeShownForProblem) {
          this.noticeShownForProblem = true;
          new Notice(`Graph Node Weight：${problem.message}`, 7000);
        }
      },
      onStatusChange: () => this.refreshStatus(),
    });

    this.addSettingTab(new GraphNodeWeightSettingTab(this.app, this));
    this.registerEditorSuggest(new ManualWeightEditorSuggest(this.app, this));
    this.registerEvents();
    this.addCommands();

    // Safety net for graphs opened after layout-change, or nodes rebuilt outside setData.
    this.registerInterval(
      window.setInterval(() => {
        if (!this.disposed) this.sweepGraphs();
      }, 1000),
    );

    this.app.workspace.onLayoutReady(() => {
      if (this.disposed) return;
      this.layoutReady = true;
      this.recomputeNow();
      this.sweepGraphs();

      const syntax = this.service.getSyntax();
      if (syntax.error) {
        console.warn(`[Graph Node Weight] ${syntax.error}`);
        new Notice(`Graph Node Weight：${syntax.error}`, 8000);
      }
      this.refreshStatus();
    });
  }

  override onunload(): void {
    this.disposed = true;
    this.statusListener = null;

    if (this.recomputeTimer !== null) {
      window.clearTimeout(this.recomputeTimer);
      this.recomputeTimer = null;
    }
    if (this.redrawTimer !== null) {
      window.clearTimeout(this.redrawTimer);
      this.redrawTimer = null;
    }

    try {
      this.patchManager?.destroy();
    } catch (error) {
      console.warn("[Graph Node Weight] Error while restoring graph nodes", error);
    }
    try {
      this.service?.dispose();
    } catch (error) {
      console.warn("[Graph Node Weight] Error while disposing weight cache", error);
    }
  }

  // ------------------------------------------------------------------ settings

  private async loadSettings(): Promise<void> {
    try {
      const data: unknown = await this.loadData();
      this.settings = normalizeSettings(data);
    } catch (error) {
      console.warn("[Graph Node Weight] Could not load settings; using defaults", error);
      this.settings = normalizeSettings(DEFAULT_SETTINGS);
    }
  }

  /** Serialize writes so rapid keystrokes in settings cannot finish out of order. */
  private persistSettings(): Promise<void> {
    this.saveChain = this.saveChain.then(async () => {
      if (this.disposed) return;
      try {
        await this.saveData(this.settings);
      } catch (error) {
        console.warn("[Graph Node Weight] Could not save settings", error);
        new Notice("Graph Node Weight：保存设置失败，请检查仓库是否可写。", 6000);
      }
    });
    return this.saveChain;
  }

  /**
   * Apply a settings change: normalize, optionally recompile/drop the manual
   * marker cache, immediately redraw tracked graphs, then persist.
   */
  async updateSettings(
    mutator: (draft: GraphNodeWeightSettings) => void,
    options: { invalidateManual?: boolean } = {},
  ): Promise<void> {
    if (this.disposed) return;

    const draft: GraphNodeWeightSettings = {
      ...this.settings,
      manualMultipliers: [...this.settings.manualMultipliers] as ManualMultipliers,
    };
    mutator(draft);
    this.settings = normalizeSettings(draft);

    // Syntax and duplicate-strategy changes invalidate cached marker levels.
    this.service.reloadSyntax(options.invalidateManual === true);
    this.patchManager.redrawAll();
    this.refreshStatus();
    await this.persistSettings();
  }

  async resetToDefaults(): Promise<void> {
    if (this.disposed) return;
    this.settings = normalizeSettings(DEFAULT_SETTINGS);
    this.service.reloadSyntax(true);
    this.patchManager.redrawAll();
    this.refreshStatus();
    await this.persistSettings();
  }

  getCompiledSyntax(): CompiledManualSyntax {
    return this.service.getSyntax();
  }

  getPatchStatus(): PatchStatus {
    if (!this.patchManager) {
      return { attachedRenderers: 0, patchedNodes: 0, skippedNodes: 0, lastProblem: null };
    }
    return this.patchManager.getStatus();
  }

  /** Recompute links, drop cached manual levels, and request a redraw. */
  refreshGraph(showNotice = true): void {
    if (this.disposed) return;
    this.service.clearManualCache();
    this.recomputeNow();
    if (showNotice) new Notice("Graph Node Weight：已刷新图谱节点权重。");
  }

  private recomputeNow(): void {
    if (this.disposed) return;
    this.service.recomputeInbound();
    this.patchManager.redrawAll();
    this.refreshStatus();
  }

  private scheduleRecompute(delay = 160): void {
    if (this.disposed) return;
    if (this.recomputeTimer !== null) window.clearTimeout(this.recomputeTimer);
    this.recomputeTimer = window.setTimeout(() => {
      this.recomputeTimer = null;
      if (!this.disposed) this.recomputeNow();
    }, delay);
  }

  private scheduleRedraw(delay = 50): void {
    if (this.disposed || this.redrawTimer !== null) return;
    this.redrawTimer = window.setTimeout(() => {
      this.redrawTimer = null;
      if (this.disposed) return;
      this.patchManager.redrawAll();
      this.refreshStatus();
    }, delay);
  }

  private refreshStatus(): void {
    try {
      this.statusListener?.();
    } catch (error) {
      console.debug("[Graph Node Weight] Status listener failed", error);
    }
  }

  // -------------------------------------------------------------------- events

  private registerEvents(): void {
    this.registerEvent(
      this.app.metadataCache.on("resolved", () => {
        this.scheduleRecompute(150);
      }),
    );

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (this.disposed) return;
        // Keeps the previous cached level visible while the note is re-read.
        this.service.handleModify(file);
      }),
    );

    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (this.disposed) return;
        this.service.handleDelete(file);
        this.scheduleRecompute(80);
        this.scheduleRedraw(30);
      }),
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (this.disposed) return;
        this.service.handleRename(file, oldPath);
        this.scheduleRecompute(100);
        this.scheduleRedraw(30);
      }),
    );

    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.sweepGraphs();
      }),
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.sweepGraphs();
      }),
    );
  }

  // ------------------------------------------------------------------ graph hook

  private collectGraphRenderers(): GraphRendererLike[] {
    const renderers: GraphRendererLike[] = [];
    for (const type of GRAPH_VIEW_TYPES) {
      let leaves: WorkspaceLeaf[] = [];
      try {
        leaves = this.app.workspace.getLeavesOfType(type);
      } catch (error) {
        console.debug(`[Graph Node Weight] Could not list ${type} leaves`, error);
        continue;
      }

      for (const leaf of leaves) {
        try {
          const view = leaf.view as unknown as { renderer?: unknown } | null;
          const renderer = view?.renderer;
          if (renderer && (typeof renderer === "object" || typeof renderer === "function")) {
            renderers.push(renderer as GraphRendererLike);
          }
        } catch (error) {
          console.debug("[Graph Node Weight] Skipping inaccessible graph view", error);
        }
      }
    }
    return renderers;
  }

  private sweepGraphs(): void {
    if (this.disposed || !this.layoutReady || !this.patchManager) return;
    try {
      this.patchManager.sync(this.collectGraphRenderers());
    } catch (error) {
      console.warn("[Graph Node Weight] Graph sweep failed", error);
    }
  }

  // ------------------------------------------------------------------- editing

  private getActiveSourceEditor(): Editor | null {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || !view.file) return null;
    if (view.getMode() !== "source") return null;
    return view.editor ?? null;
  }

  private openManualWeightPicker(): void {
    const editor = this.getActiveSourceEditor();
    if (!editor) {
      new Notice("Graph Node Weight：请先打开 Markdown 笔记并切换到编辑模式（源码或实时预览）。", 5000);
      return;
    }
    if (!canInsertManualMarkers(this.settings)) {
      new Notice(
        "Graph Node Weight：当前前缀和后缀均为空。请在插件设置中填写前缀或后缀，或手动输入完整标记。",
        6000,
      );
      return;
    }
    new ManualWeightPickerModal(this.app, this, editor).open();
  }

  /** Replace the current selection (or insert at cursor) with a manual weight marker. */
  insertManualMarkerIntoEditor(editor: Editor, marker: string): void {
    try {
      editor.replaceRange(marker, editor.getCursor("from"), editor.getCursor("to"));
      editor.setCursor(editor.getCursor("to"));
    } catch (error) {
      console.warn("[Graph Node Weight] Could not insert manual weight marker", error);
      new Notice("Graph Node Weight：插入手动权重标记失败。", 5000);
    }
  }

  private addCommands(): void {
    this.addCommand({
      id: "insert-manual-weight",
      name: "插入手动权重标记（1–5）",
      callback: () => this.openManualWeightPicker(),
    });

    this.addCommand({
      id: "refresh-graph-node-weights",
      name: "刷新图谱节点大小",
      callback: () => this.refreshGraph(true),
    });

    this.addCommand({
      id: "toggle-auto-weight",
      name: "切换自动权重（反向链接）",
      callback: async () => {
        await this.updateSettings((draft) => {
          draft.autoEnabled = !draft.autoEnabled;
        });
        new Notice(`Graph Node Weight：自动权重已${this.settings.autoEnabled ? "开启" : "关闭"}。`);
      },
    });

    this.addCommand({
      id: "toggle-manual-weight",
      name: "切换手动权重（1–5 级标记）",
      callback: async () => {
        await this.updateSettings((draft) => {
          draft.manualEnabled = !draft.manualEnabled;
        });
        new Notice(`Graph Node Weight：手动权重已${this.settings.manualEnabled ? "开启" : "关闭"}。`);
      },
    });
  }
}
