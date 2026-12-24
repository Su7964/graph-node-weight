import { computeWeightTier, WEIGHT_TIER_RGB, type WeightColorConfig } from "./colors";

/** Structural view of an Obsidian GraphNode (internal API, version tolerant). */
export interface GraphNodeLike {
  id?: unknown;
  /** "" for regular notes; "focused" / "tag" / "unresolved" / "attachment" otherwise. */
  type?: unknown;
  getFillColor?: (...args: unknown[]) => unknown;
  [key: string]: unknown;
}

/** Structural view of the PIXI-backed graph renderer owned by a graph view. */
export interface GraphRendererLike {
  nodes?: GraphNodeLike[] | null;
  setData?: (...args: unknown[]) => unknown;
  initGraphics?: (...args: unknown[]) => unknown;
  changed?: () => unknown;
  getHighlightNode?: () => unknown;
  [key: string]: unknown;
}

/** The plugin's runtime settings object. Treated as immutable; a new object on every change. */
export type RuntimeColorConfig = WeightColorConfig & { enabled: boolean };

/**
 * Bridge between the graph patch and plugin state. getRevision() increases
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
  getConfig: () => RuntimeColorConfig;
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

type FillColorArgs = unknown[];
type FillColorMethod = (...args: unknown[]) => unknown;
type RendererMethodKey = "setData" | "initGraphics";

interface NodePatch {
  state: RendererState;
  orig: FillColorMethod;
  wrapper: FillColorMethod;
  hadOwn: boolean;
  restored: boolean;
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

const WRAPPED_METHOD_KEYS: readonly RendererMethodKey[] = ["setData", "initGraphics"];

/** Node types that keep Obsidian's native colour (tags, placeholders, attachments, local-graph centre). */
const NATIVE_COLOR_TYPES = new Set(["focused", "tag", "unresolved", "attachment"]);

/** Neutral tint returned only if the native method threw before producing a fill colour. */
const SAFE_FALLBACK_COLOR = { rgb: 0xffffff, a: 1 };

function isObject(value: unknown): value is Record<string, unknown> {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

function alphaOf(base: unknown): number {
  if (isObject(base)) {
    const alpha = base.a;
    if (typeof alpha === "number" && Number.isFinite(alpha) && alpha >= 0) return Math.min(1, alpha);
  }
  return 1;
}

/** True when the node should keep its native fill colour (hover highlight, special node types). */
function keepsNativeColor(node: GraphNodeLike, renderer: GraphRendererLike): boolean {
  try {
    if (typeof renderer.getHighlightNode === "function" && renderer.getHighlightNode() === node) return true;
  } catch {
    // Highlight probing is best-effort; a failure just means we do not detect the highlight.
  }
  return typeof node.type === "string" && NATIVE_COLOR_TYPES.has(node.type);
}

/**
 * Safely hooks Obsidian's undocumented graph renderer to colour nodes by weight.
 *
 * Primary strategy: wrap each GraphNode's getFillColor() (the method Obsidian
 * 1.5-1.16 uses for circle tint, see GraphNode.render). The wrapped method asks
 * the original for the base colour, preserves its alpha, and substitutes the
 * tier tint computed from inbound links + manual level. Renderer.setData and
 * initGraphics are wrapped so nodes created by later graph rebuilds are patched
 * immediately.
 *
 * Native colours are preserved for hover highlights, the focused local-graph
 * centre, tags, unresolved links and attachments. Node sizes are never touched.
 *
 * Degradation: anything unexpected is caught. Nodes without a writable
 * getFillColor stay native, a disabled plugin or unloaded state calls the
 * original method, and any error while evaluating a node falls back to the
 * native result. Unload restores every wrapper still on top of the property chain.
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
        this.reportProblem("sync-renderer", "同步图谱渲染器时出错，该图谱保持原生节点颜色。", error);
      }
    }

    for (const [renderer, state] of [...this.states.entries()]) {
      if (!live.has(renderer)) this.detach(renderer, state, true);
    }
  }

  /** Request a redraw of every tracked graph; colours are recomputed from current config/weights. */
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
            manager.reportProblem("refresh-after-data", "图谱数据更新后应用节点颜色时出错，已回退到原生颜色。", error);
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
      this.reportProblem("initial-patch", "初始化图谱节点着色时出错，已回退到原生颜色。", error);
    }

    this.emitStatusIfChanged();
    return state;
  }

  // ------------------------------------------------------------------- nodes

  /**
   * Wrap getFillColor on every unpatched node. Returns the number of newly
   * added node wrappers. Safe to call repeatedly; patched nodes are skipped in O(1).
   */
  private patchNodes(renderer: GraphRendererLike, state: RendererState): number {
    let nodes: GraphNodeLike[] | null | undefined;
    try {
      nodes = renderer.nodes;
    } catch (error) {
      this.reportProblem("read-nodes", "读取图谱节点列表失败，已回退到原生颜色。", error);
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

      if (typeof node.getFillColor !== "function") {
        skipped += 1;
        continue;
      }

      const hadOwn = Object.prototype.hasOwnProperty.call(node, "getFillColor");
      const orig = node.getFillColor;
      const patch: NodePatch = {
        state,
        orig,
        wrapper: null as unknown as FillColorMethod,
        hadOwn,
        restored: false,
      };
      const manager = this;
      const wrapper = function (this: GraphNodeLike, ...args: unknown[]): unknown {
        return manager.invokeNode(node, patch, args);
      };
      patch.wrapper = wrapper;

      try {
        (node as { getFillColor?: FillColorMethod }).getFillColor = wrapper;
        if (node.getFillColor !== wrapper) throw new Error("getFillColor 赋值未生效");
      } catch (error) {
        patch.restored = true;
        try {
          if (node.getFillColor === wrapper) {
            if (hadOwn) (node as { getFillColor?: FillColorMethod }).getFillColor = orig;
            else delete (node as { getFillColor?: FillColorMethod }).getFillColor;
          }
        } catch {
          // Best-effort rollback only.
        }
        this.reportProblem("patch-node", "无法写入某个节点的 getFillColor，该节点将继续使用原生颜色。", error);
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

  private invokeNode(node: GraphNodeLike, patch: NodePatch, args: FillColorArgs): unknown {
    const original = (): unknown => patch.orig.apply(node, args);

    let base: unknown;
    try {
      base = original();
    } catch (error) {
      this.reportProblem("native-color", "原生节点颜色计算失败，已使用安全颜色。", error);
      base = SAFE_FALLBACK_COLOR;
    }

    try {
      const state = patch.state;
      const isActive = state.active && this.states.get(state.renderer) === state;
      if (!isActive) return base;

      const config = this.options.getConfig();
      if (!config || !config.enabled) return base;
      if (!config.autoEnabled && !config.manualEnabled) return base;
      if (keepsNativeColor(node, state.renderer)) return base;

      const id = typeof node.id === "string" ? node.id : "";
      if (id.length === 0) return base;

      const inbound = config.autoEnabled ? this.options.resolver.getInboundCount(id) : 0;
      const manual = config.manualEnabled ? this.options.resolver.getManualLevel(id) : null;
      const tier = computeWeightTier(config, inbound, manual);

      return { rgb: WEIGHT_TIER_RGB[tier], a: alphaOf(base) };
    } catch (error) {
      this.reportProblem("evaluate-node", "计算节点颜色时出错，已回退到原生颜色。", error);
      return base;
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
    // Inert first: even wrappers that cannot be restored now delegate to the native colour.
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

      if (node.getFillColor === patch.wrapper) {
        try {
          if (patch.hadOwn) (node as { getFillColor?: FillColorMethod }).getFillColor = patch.orig;
          else delete (node as { getFillColor?: FillColorMethod }).getFillColor;
        } catch (error) {
          this.reportProblem("restore-node", "恢复某个节点的原生 getFillColor 时出错；插件接管已停用。", error);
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
      this.reportProblem("redraw", "请求图谱重绘失败；节点颜色会在下一次重绘时生效。", error);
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
