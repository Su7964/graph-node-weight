import { computeNodeSize, type SizingConfig } from "./sizing";

export interface GraphNodeLike {
  id?: unknown;
  getSize?: (...args: unknown[]) => number;
  [key: string]: unknown;
}

export interface GraphRendererLike {
  nodes?: GraphNodeLike[] | null;
  setData?: (...args: unknown[]) => unknown;
  initGraphics?: (...args: unknown[]) => unknown;
  changed?: () => unknown;
  [key: string]: unknown;
}

/** The plugin's runtime settings object. Treated as immutable; a new object on every change. */
export interface RuntimeSizingConfig extends SizingConfig {
  enabled: boolean;
}

/**
 * Bridge between the graph patch and plugin state. getRevision() must increase
 * whenever inbound counts, loaded manual weights, or compiled syntax change.
 */
export interface NodeWeightResolver {
  getInboundCount(path: string): number;
  getManualLevel(path: string): number | null;
  getRevision(): number;
}

export interface PatchProblem {
  key: string;
  message: string;
  error?: unknown;
}

export interface GraphPatchManagerOptions {
  getConfig: () => RuntimeSizingConfig;
  resolver: NodeWeightResolver;
  onProblem?: (problem: PatchProblem) => void;
  onStatusChange?: () => void;
}

export interface PatchStatus {
  attachedRenderers: number;
  patchedNodes: number;
  skippedNodes: number;
  lastProblem: string | null;
}

type SizeArgs = unknown[];
type SizeMethod = (...args: unknown[]) => number;
type RendererMethodKey = "setData" | "initGraphics";

interface SizeCache {
  config: RuntimeSizingConfig;
  revision: number;
  id: string;
  size: number;
}

interface NodePatch {
  state: RendererState;
  orig: SizeMethod;
  wrapper: SizeMethod;
  hadOwn: boolean;
  restored: boolean;
  cache: SizeCache | null;
}

interface WrappedMethod {
  key: RendererMethodKey;
  orig: (...args: unknown[]) => unknown;
  wrapper: (...args: unknown[]) => unknown;
  hadOwn: boolean;
}

interface RendererState {
  renderer: GraphRendererLike;
  active: boolean;
  wrappedMethods: WrappedMethod[];
  patchedNodes: Set<GraphNodeLike>;
  patchedCount: number;
  skippedCount: number;
}

const SAFE_FALLBACK_SIZE = 12;
const WRAPPED_METHOD_KEYS: readonly RendererMethodKey[] = ["setData", "initGraphics"];

function isObject(value: unknown): value is Record<string, unknown> {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

/**
 * Safely hooks Obsidian's undocumented graph renderer.
 *
 * Primary strategy: wrap each GraphNode's getSize() (the same method Obsidian
 * 1.5-1.16 uses to size circles, labels and link endpoints). Renderer.setData
 * and initGraphics are wrapped so nodes created by later graph rebuilds are
 * patched immediately.
 *
 * Degradation: anything unexpected is caught. Nodes without a writable getSize
 * are left native, a disabled plugin calls the original method, and any error
 * in sizing falls back to the native result. Unload restores every wrapper that
 * is still on top of the property chain.
 */
export class GraphPatchManager {
  private readonly states = new Map<GraphRendererLike, RendererState>();
  private readonly nodePatches = new WeakMap<GraphNodeLike, NodePatch>();
  private readonly reportedProblems = new Set<string>();
  private lastStatusKey = "";
  private lastProblem: string | null = null;

  constructor(private readonly options: GraphPatchManagerOptions) {}

  /** Attach to the supplied renderers and patch their current nodes; detach stale renderers. */
  sync(renderers: Iterable<GraphRendererLike | null | undefined>): void {
    const live = new Set<GraphRendererLike>();

    for (const renderer of renderers) {
      if (!isObject(renderer)) continue;
      const typed = renderer as GraphRendererLike;
      if (live.has(typed)) continue;
      live.add(typed);

      try {
        let state = this.states.get(typed);
        if (!state) state = this.attach(typed);
        const added = this.patchNodes(typed, state);
        if (added > 0) this.safeChanged(typed);
      } catch (error) {
        this.reportProblem("sync-renderer", "同步图谱渲染器时出错，该图谱保持原生节点大小。", error);
      }
    }

    for (const [renderer, state] of [...this.states.entries()]) {
      if (!live.has(renderer)) this.detach(renderer, state, true);
    }
  }

  /** Request a redraw of every tracked graph; cached sizes are reused when config/revision match. */
  redrawAll(): void {
    for (const state of this.states.values()) this.safeChanged(state.renderer);
  }

  /** Restore all nodes and renderer methods, then redraw. Safe to call more than once. */
  destroy(): void {
    for (const [renderer, state] of [...this.states.entries()]) this.detach(renderer, state, true);
  }

  getStatus(): PatchStatus {
    let patchedNodes = 0;
    let skippedNodes = 0;
    for (const state of this.states.values()) {
      patchedNodes += state.patchedCount;
      skippedNodes += state.skippedCount;
    }
    return {
      attachedRenderers: this.states.size,
      patchedNodes,
      skippedNodes,
      lastProblem: this.lastProblem,
    };
  }

  // ------------------------------------------------------------------ attach

  private attach(renderer: GraphRendererLike): RendererState {
    const state: RendererState = {
      renderer,
      active: true,
      wrappedMethods: [],
      patchedNodes: new Set(),
      patchedCount: 0,
      skippedCount: 0,
    };
    this.states.set(renderer, state);

    for (const key of WRAPPED_METHOD_KEYS) {
      let candidate: unknown;
      try {
        candidate = renderer[key];
      } catch (error) {
        this.reportProblem(`read-${key}`, `读取图谱的 ${key} 方法失败，仍会通过定时扫描补挂节点。`, error);
        continue;
      }
      if (typeof candidate !== "function") continue;

      const orig = candidate as (...args: unknown[]) => unknown;
      const hadOwn = Object.prototype.hasOwnProperty.call(renderer, key);
      const manager = this;
      const wrapper = function (this: unknown, ...args: unknown[]): unknown {
        const receiver = (isObject(this) ? this : renderer) as unknown as GraphRendererLike;
        const result = orig.apply(receiver, args);

        if (state.active && manager.states.get(renderer) === state) {
          try {
            const added = manager.patchNodes(renderer, state);
            if (added > 0) manager.safeChanged(renderer);
          } catch (error) {
            manager.reportProblem("refresh-after-data", "图谱数据更新后应用节点大小时出错，已回退到原生大小。", error);
          }
        }
        return result;
      };

      try {
        (renderer as Record<string, unknown>)[key] = wrapper;
        if (renderer[key] === wrapper) {
          state.wrappedMethods.push({ key, orig, wrapper, hadOwn });
        } else {
          this.reportProblem(
            `wrap-${key}`,
            `无法包装图谱的 ${key} 方法，新建节点将在下一次扫描时补挂。`,
          );
        }
      } catch (error) {
        this.reportProblem(
          `wrap-${key}`,
          `无法包装图谱的 ${key} 方法，新建节点将在下一次扫描时补挂。`,
          error,
        );
      }
    }

    try {
      const added = this.patchNodes(renderer, state);
      if (added > 0) this.safeChanged(renderer);
    } catch (error) {
      this.reportProblem("initial-patch", "初始化图谱节点大小时出错，已回退到原生大小。", error);
    }

    this.emitStatusIfChanged();
    return state;
  }

  // ------------------------------------------------------------------- nodes

  /**
   * Wrap getSize on every unpatched node. Returns the number of newly added
   * node wrappers. Safe to call repeatedly; patched nodes are skipped in O(1).
   */
  private patchNodes(renderer: GraphRendererLike, state: RendererState): number {
    let nodes: GraphNodeLike[] | null | undefined;
    try {
      nodes = renderer.nodes;
    } catch (error) {
      this.reportProblem("read-nodes", "读取图谱节点列表失败，已回退到原生大小。", error);
      return 0;
    }
    if (!Array.isArray(nodes)) {
      this.updateCounts(state, 0, 0);
      return 0;
    }

    let patched = 0;
    let skipped = 0;
    let added = 0;

    for (const candidate of nodes) {
      if (!isObject(candidate)) {
        skipped += 1;
        continue;
      }
      const node = candidate as GraphNodeLike;
      const existing = this.nodePatches.get(node);

      if (existing && existing.state === state && !existing.restored) {
        state.patchedNodes.add(node);
        patched += 1;
        continue;
      }

      if (existing && !existing.restored) {
        // The node moved from another renderer state; transfer ownership without re-wrapping.
        existing.state.patchedNodes.delete(node);
        existing.state = state;
        state.patchedNodes.add(node);
        patched += 1;
        continue;
      }

      if (typeof node.getSize !== "function") {
        skipped += 1;
        continue;
      }

      const hadOwn = Object.prototype.hasOwnProperty.call(node, "getSize");
      const orig = node.getSize;
      const patch: NodePatch = {
        state,
        orig,
        wrapper: null as unknown as SizeMethod,
        hadOwn,
        restored: false,
        cache: null,
      };
      const manager = this;
      const wrapper = function (this: GraphNodeLike, ...args: unknown[]): number {
        return manager.invokeNode(node, patch, args);
      };
      patch.wrapper = wrapper;

      try {
        (node as { getSize?: SizeMethod }).getSize = wrapper;
        if (node.getSize !== wrapper) throw new Error("getSize 赋值未生效");
      } catch (error) {
        patch.restored = true;
        try {
          if (node.getSize === wrapper) {
            if (hadOwn) (node as { getSize?: SizeMethod }).getSize = orig;
            else delete (node as { getSize?: SizeMethod }).getSize;
          }
        } catch {
          // Best-effort rollback only.
        }
        this.reportProblem("patch-node", "无法写入某个节点的 getSize，该节点将继续使用原生大小。", error);
        skipped += 1;
        continue;
      }

      this.nodePatches.set(node, patch);
      state.patchedNodes.add(node);
      patched += 1;
      added += 1;
    }

    this.updateCounts(state, patched, skipped);
    this.pruneDetachedNodes(renderer, state);
    return added;
  }

  private invokeNode(node: GraphNodeLike, patch: NodePatch, args: SizeArgs): number {
    const state = patch.state;
    const original = (): number => patch.orig.apply(node, args);

    try {
      const isActive = state.active && this.states.get(state.renderer) === state;
      if (!isActive) return original();

      const config = this.options.getConfig();
      if (!config || !config.enabled) return original();

      const id = typeof node.id === "string" ? node.id : "";
      const revision = this.options.resolver.getRevision();
      const cached = patch.cache;
      if (cached && cached.config === config && cached.revision === revision && cached.id === id) {
        return cached.size;
      }

      const inbound = config.autoEnabled && id.length > 0 ? this.options.resolver.getInboundCount(id) : 0;
      const manual = config.manualEnabled && id.length > 0 ? this.options.resolver.getManualLevel(id) : null;
      const size = computeNodeSize(config, inbound, manual);

      if (!Number.isFinite(size) || size <= 0) return original();
      patch.cache = { config, revision, id, size };
      return size;
    } catch (error) {
      this.reportProblem("evaluate-node", "计算节点大小时出错，已回退到原生大小。", error);
      try {
        return original();
      } catch (nativeError) {
        this.reportProblem("native-fallback", "原生节点大小计算也失败，已使用安全常量。", nativeError);
        return SAFE_FALLBACK_SIZE;
      }
    }
  }

  private updateCounts(state: RendererState, patched: number, skipped: number): void {
    if (state.patchedCount === patched && state.skippedCount === skipped) return;
    state.patchedCount = patched;
    state.skippedCount = skipped;
    this.emitStatusIfChanged();
  }

  /** Bound memory when Obsidian rebuilds a graph many times while it stays open. */
  private pruneDetachedNodes(renderer: GraphRendererLike, state: RendererState): void {
    if (state.patchedNodes.size <= state.patchedCount * 2 + 64) return;
    const liveNodes = new Set<GraphNodeLike>(Array.isArray(renderer.nodes) ? renderer.nodes : []);
    for (const node of [...state.patchedNodes]) {
      if (liveNodes.has(node)) continue;
      state.patchedNodes.delete(node);
      const patch = this.nodePatches.get(node);
      if (patch && patch.state === state) {
        // Removed nodes are already discarded by the graph; wrapper becomes unreachable with the node.
        patch.restored = true;
        this.nodePatches.delete(node);
      }
    }
  }

  // ------------------------------------------------------------------ detach

  private detach(renderer: GraphRendererLike, state: RendererState, redraw: boolean): void {
    // Inert first: even wrappers that cannot be restored now delegate to native getSize.
    state.active = false;

    for (const wrapped of [...state.wrappedMethods].reverse()) {
      try {
        const record = renderer as Record<string, unknown>;
        if (record[wrapped.key] !== wrapped.wrapper) continue;
        if (wrapped.hadOwn) record[wrapped.key] = wrapped.orig;
        else delete record[wrapped.key];
      } catch (error) {
        this.reportProblem("restore-method", "恢复图谱原生方法时出错；插件接管已停用。", error);
      }
    }
    state.wrappedMethods.length = 0;

    for (const node of [...state.patchedNodes]) {
      const patch = this.nodePatches.get(node);
      state.patchedNodes.delete(node);
      if (!patch || patch.state !== state) continue;

      if (node.getSize === patch.wrapper) {
        try {
          if (patch.hadOwn) (node as { getSize?: SizeMethod }).getSize = patch.orig;
          else delete (node as { getSize?: SizeMethod }).getSize;
        } catch (error) {
          this.reportProblem("restore-node", "恢复某个节点的原生 getSize 时出错；插件接管已停用。", error);
        }
      }
      // If another plugin wrapped on top of ours, leave that wrapper in place; ours is already inert.
      patch.restored = true;
      this.nodePatches.delete(node);
    }

    state.patchedNodes.clear();
    state.patchedCount = 0;
    state.skippedCount = 0;
    this.states.delete(renderer);

    if (redraw) this.safeChanged(renderer);
    this.emitStatusIfChanged();
  }

  // ------------------------------------------------------------------ status

  private safeChanged(renderer: GraphRendererLike): void {
    try {
      if (typeof renderer.changed === "function") renderer.changed();
    } catch (error) {
      this.reportProblem("redraw", "请求图谱重绘失败；节点大小会在下一次重绘时生效。", error);
    }
  }

  private reportProblem(key: string, message: string, error?: unknown): void {
    this.lastProblem = message;
    this.emitStatusIfChanged();
    if (this.reportedProblems.has(key)) return;
    this.reportedProblems.add(key);
    try {
      this.options.onProblem?.({ key, message, error });
    } catch {
      // Diagnostics must never break graph rendering.
    }
  }

  private emitStatusIfChanged(): void {
    const status = this.getStatus();
    const key = `${status.attachedRenderers}|${status.patchedNodes}|${status.skippedNodes}|${status.lastProblem ?? ""}`;
    if (key === this.lastStatusKey) return;
    this.lastStatusKey = key;
    try {
      this.options.onStatusChange?.();
    } catch {
      // UI listener failure (for example a closed settings tab) is non-fatal.
    }
  }
}
