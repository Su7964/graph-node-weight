import { App, TFile, TFolder, type TAbstractFile } from "obsidian";
import type { NodeWeightResolver } from "./graph-patch";
import { ManualWeightCache } from "./manual-cache";
import {
  compileManualSyntax,
  type CompiledManualSyntax,
  type GraphNodeWeightSettings,
} from "./settings";
import { countInboundLinks, type ResolvedLinksLike } from "./colors";

export interface WeightServiceCallbacks {
  /** A lazy note read settled (level or null). Revision already bumped. */
  onManualReady?: (path: string) => void;
  onReadError?: (path: string, error: unknown) => void;
}

/**
 * Owns derived graph data:
 *  - inbound link counts built from metadataCache.resolvedLinks (O(V + E));
 *  - lazy, bounded-concurrency manual marker cache (O(visible notes) reads).
 *
 * `revision` increases whenever anything that can change a node's colour changes;
 * resolver consumers can use it to invalidate per-node derived state.
 */
export class WeightService implements NodeWeightResolver {
  private readonly cache: ManualWeightCache;
  private inboundCounts: Map<string, number> = new Map();
  private syntax: CompiledManualSyntax;
  private revision = 0;

  constructor(
    private readonly app: App,
    private readonly getSettings: () => GraphNodeWeightSettings,
    private readonly callbacks: WeightServiceCallbacks = {},
  ) {
    this.syntax = compileManualSyntax(getSettings());
    this.cache = new ManualWeightCache({
      readText: (path) => this.readNote(path),
      isEligible: (path) => path.toLowerCase().endsWith(".md"),
      getRegex: () => this.syntax.regex,
      getStrategy: () => this.getSettings().duplicateStrategy,
      maxConcurrent: 16,
      onReady: (path) => {
        this.revision += 1;
        try {
          this.callbacks.onManualReady?.(path);
        } catch (error) {
          console.warn("[Graph Node Weight] onManualReady callback failed", error);
        }
      },
      onError: (path, error) => {
        try {
          this.callbacks.onReadError?.(path, error);
        } catch {
          // Ignore diagnostics callback failures.
        }
      },
    });
  }

  getRevision(): number {
    return this.revision;
  }

  getInboundCount(path: string): number {
    return this.inboundCounts.get(path) ?? 0;
  }

  getManualLevel(path: string): number | null {
    return this.cache.get(path);
  }

  getSyntax(): CompiledManualSyntax {
    return this.syntax;
  }

  get pendingManualReads(): number {
    return this.cache.pendingCount;
  }

  get cachedManualNotes(): number {
    return this.cache.size;
  }

  /** Rebuild inbound counts from Obsidian's resolved link index and bump revision. */
  recomputeInbound(): void {
    try {
      const resolved = this.app.metadataCache.resolvedLinks as unknown as ResolvedLinksLike;
      this.inboundCounts = countInboundLinks(resolved);
    } catch (error) {
      console.warn("[Graph Node Weight] Could not read resolved links; keeping previous counts", error);
    }
    this.revision += 1;
  }

  /** Recompile the manual matcher. Syntax changes drop cached levels. */
  reloadSyntax(clearCache: boolean): void {
    this.syntax = compileManualSyntax(this.getSettings());
    if (clearCache) {
      this.cache.clear();
      this.revision += 1;
    }
  }

  clearManualCache(): void {
    this.cache.clear();
    this.revision += 1;
  }

  /** Vault modify: refresh cached reads without dropping the last known value. */
  handleModify(file: TAbstractFile): boolean {
    if (!(file instanceof TFile) || file.extension.toLowerCase() !== "md") return false;
    return this.cache.refresh(file.path);
  }

  handleDelete(file: TAbstractFile): boolean {
    const isFolder = file instanceof TFolder;
    const had = isFolder ? this.cache.invalidatePrefix(file.path) : this.cache.invalidate(file.path);
    if (had) this.revision += 1;
    return had;
  }

  handleRename(file: TAbstractFile, oldPath: string): boolean {
    const newPath = file.path;
    if (oldPath === newPath) return false;
    const moved =
      file instanceof TFolder
        ? this.cache.renamePrefix(oldPath, newPath)
        : this.cache.rename(oldPath, newPath);
    this.revision += 1;
    return moved;
  }

  dispose(): void {
    this.cache.dispose();
  }

  private async readNote(path: string): Promise<string | null> {
    let file: TAbstractFile | null = null;
    try {
      file = this.app.vault.getAbstractFileByPath(path);
    } catch {
      return null;
    }
    if (!(file instanceof TFile)) return null;
    if (file.extension.toLowerCase() !== "md") return null;
    try {
      return await this.app.vault.cachedRead(file);
    } catch {
      return null;
    }
  }
}
