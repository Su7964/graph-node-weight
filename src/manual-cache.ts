import { parseManualWeight } from "./markdown";
import type { DuplicateStrategy } from "./settings";

export interface ManualWeightCacheOptions {
  /** Read a note as text; return null when it no longer exists or is not readable. */
  readText: (path: string) => Promise<string | null>;
  /** Only Markdown notes are eligible. */
  isEligible: (path: string) => boolean;
  /** Current compiled matcher; read at completion time. */
  getRegex: () => RegExp;
  getStrategy: () => DuplicateStrategy;
  /** Parallel reads; keeps large vaults responsive while the graph fills in. */
  maxConcurrent?: number;
  /** Called once per completed read, including cached "no marker" results. */
  onReady?: (path: string, level: number | null) => void;
  onError?: (path: string, error: unknown) => void;
}

interface QueueItem {
  path: string;
  token: symbol;
}

/**
 * Lazy, bounded-concurrency cache of manual weight levels. Graph nodes trigger
 * reads only for notes that are actually visible; results are invalidated on
 * modify/rename/delete/syntax changes. In-flight reads are discarded when
 * their token is no longer current.
 */
export class ManualWeightCache {
  private readonly cache = new Map<string, number | null>();
  /** Queued + in-flight paths mapped to their current token. */
  private readonly pending = new Map<string, symbol>();
  private readonly queue: QueueItem[] = [];
  private readonly maxConcurrent: number;
  private inFlight = 0;
  private disposed = false;

  constructor(private readonly options: ManualWeightCacheOptions) {
    const requested = options.maxConcurrent ?? 16;
    this.maxConcurrent = Number.isFinite(requested) ? Math.min(128, Math.max(1, Math.floor(requested))) : 16;
  }

  /** Number of paths with a settled cache entry (a level or null). */
  get size(): number {
    return this.cache.size;
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  has(path: string): boolean {
    return this.cache.has(path);
  }

  /**
   * Return the cached level (or null), scheduling one async read on a miss.
   * While loading, callers receive null = no manual marker yet, never an error.
   */
  get(path: string): number | null {
    if (this.cache.has(path)) return this.cache.get(path) ?? null;
    if (this.disposed || !this.options.isEligible(path)) return null;
    if (!this.pending.has(path)) this.enqueue(path);
    return null;
  }

  /** Forget one path. Returns true if it was cached or queued/in-flight. */
  invalidate(path: string): boolean {
    const had = this.cache.delete(path) || this.pending.delete(path);
    return had;
  }

  /**
   * Re-read a tracked note while keeping its previous cached level visible
   * until the new result arrives (avoids a neutral flicker while typing).
   * Returns false when the path is not tracked, in which case nothing is read.
   */
  refresh(path: string): boolean {
    if (this.disposed || !this.options.isEligible(path)) return false;
    const tracked = this.cache.has(path) || this.pending.has(path);
    if (!tracked) return false;
    // Invalidate any in-flight token; the stale cached value stays readable.
    this.pending.delete(path);
    this.enqueue(path);
    return true;
  }

  /** Forget a folder subtree (vault folder delete or rename source). */
  invalidatePrefix(prefix: string): boolean {
    let had = false;
    for (const key of [...this.cache.keys()]) {
      if (this.inPrefix(key, prefix)) {
        this.cache.delete(key);
        had = true;
      }
    }
    for (const key of [...this.pending.keys()]) {
      if (this.inPrefix(key, prefix)) {
        this.pending.delete(key);
        had = true;
      }
    }
    return had;
  }

  /** Move a single file's cached value; pending work is discarded and reloaded lazily. */
  rename(oldPath: string, newPath: string): boolean {
    if (oldPath === newPath) return false;
    const hadOld = this.cache.has(oldPath) || this.pending.has(oldPath);
    this.pending.delete(oldPath);
    this.pending.delete(newPath);
    if (this.cache.has(oldPath)) {
      const value = this.cache.get(oldPath) ?? null;
      this.cache.delete(oldPath);
      this.cache.set(newPath, value);
    } else {
      this.cache.delete(newPath);
    }
    return hadOld;
  }

  /** Move cached entries under a renamed folder. Pending reads are discarded. */
  renamePrefix(oldPrefix: string, newPrefix: string): boolean {
    if (oldPrefix === newPrefix) return false;
    let moved = false;
    const movedEntries: Array<[string, number | null]> = [];

    for (const [key, value] of [...this.cache.entries()]) {
      if (!this.inPrefix(key, oldPrefix)) continue;
      this.cache.delete(key);
      movedEntries.push([this.replacePrefix(key, oldPrefix, newPrefix), value]);
      moved = true;
    }
    for (const key of [...this.pending.keys()]) {
      if (this.inPrefix(key, oldPrefix)) {
        this.pending.delete(key);
        moved = true;
      }
    }
    for (const [key, value] of movedEntries) this.cache.set(key, value);
    return moved;
  }

  /** Forget every cached value and discard all queued/in-flight work. */
  clear(): void {
    this.cache.clear();
    this.pending.clear();
    this.queue.length = 0;
  }

  dispose(): void {
    this.disposed = true;
    this.clear();
  }

  private inPrefix(path: string, prefix: string): boolean {
    return path === prefix || path.startsWith(`${prefix}/`);
  }

  private replacePrefix(path: string, oldPrefix: string, newPrefix: string): string {
    return path === oldPrefix ? newPrefix : `${newPrefix}${path.slice(oldPrefix.length)}`;
  }

  private enqueue(path: string): void {
    const token = Symbol(path);
    this.pending.set(path, token);
    this.queue.push({ path, token });
    this.pump();
  }

  private pump(): void {
    if (this.disposed) return;
    while (this.inFlight < this.maxConcurrent && this.queue.length > 0) {
      const item = this.queue.shift();
      if (!item) break;
      if (this.pending.get(item.path) !== item.token) continue;
      this.inFlight += 1;
      void this.run(item);
    }
  }

  private async run(item: QueueItem): Promise<void> {
    let accepted = false;
    let level: number | null = null;
    let failed = false;
    let failure: unknown;

    try {
      const text = await this.options.readText(item.path);
      // Discard stale results: invalidated, renamed or cleared while reading.
      if (this.pending.get(item.path) !== item.token) return;

      level = text === null ? null : parseManualWeight(text, this.options.getRegex(), this.options.getStrategy());
      this.cache.set(item.path, level);
      this.pending.delete(item.path);
      accepted = true;
    } catch (error) {
      if (this.pending.get(item.path) === item.token) {
        // Cache null so a broken/unreadable file is not retried on every frame.
        this.cache.set(item.path, null);
        this.pending.delete(item.path);
        failed = true;
        failure = error;
      }
    } finally {
      this.inFlight -= 1;
      if (failed) this.options.onError?.(item.path, failure);
      if (accepted) this.options.onReady?.(item.path, level);
      this.pump();
    }
  }
}
