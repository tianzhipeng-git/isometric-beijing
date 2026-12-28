import {
  DESKTOP_TILE_BUDGET,
  type DziLayerSpec,
  OVERVIEW_BASE_LEVEL,
  OVERVIEW_PIN_MAX_LEVEL,
  type TileBudgetProfile,
  getTileGrid,
  tileKey,
  tileUrl,
} from './dzi';
import { isTilePresent } from './mapManifest';

export type TileDrawable = ImageBitmap | HTMLImageElement | { width: number; height: number };

export type TileImageLoader = (url: string, signal?: AbortSignal) => Promise<TileDrawable>;

export interface TileCacheOptions {
  maxEntries?: number;
  maxConcurrency?: number;
  budget?: TileBudgetProfile;
  retryDelayMs?: number;
  loader?: TileImageLoader;
}

export interface TileCacheStats {
  cached: number;
  pinned: number;
  inflight: number;
  queued: number;
  hits: number;
  misses: number;
}

interface CacheEntry {
  key: string;
  image: TileDrawable;
  pinned: boolean;
  lastFrame: number;
}

interface QueuedRequest {
  key: string;
  url: string;
  pinned: boolean;
  persistent: boolean;
  priority: number;
  requestedFrame: number;
}

async function defaultBrowserLoader(url: string, signal?: AbortSignal): Promise<TileDrawable> {
  if (typeof fetch === 'function' && typeof createImageBitmap === 'function') {
    const response = await fetch(url, { signal, mode: 'cors' });
    if (!response.ok) {
      throw new Error(`Tile HTTP ${response.status}: ${url}`);
    }
    const blob = await response.blob();
    return createImageBitmap(blob);
  }

  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load tile image: ${url}`));
    img.src = url;
  });
}

function closeDrawable(image: TileDrawable): void {
  if ('close' in image && typeof image.close === 'function') {
    try {
      image.close();
    } catch {
      // Ignore already-closed bitmaps.
    }
  }
}

export class TileCache {
  private maxEntries: number;
  private maxConcurrency: number;
  private readonly retryDelayMs: number;
  private readonly loader: TileImageLoader;

  private readonly entries = new Map<string, CacheEntry>();
  private readonly pinnedKeys = new Set<string>();
  private readonly inflight = new Map<string, AbortController>();
  private readonly queue = new Map<string, QueuedRequest>();
  private readonly failedUntil = new Map<string, number>();
  private idleWaiters: Array<() => void> = [];

  private frame = 0;
  private hits = 0;
  private misses = 0;
  private disposed = false;

  constructor(options: TileCacheOptions = {}) {
    const budget = options.budget ?? DESKTOP_TILE_BUDGET;
    this.maxEntries = options.maxEntries ?? budget.maxEntries;
    this.maxConcurrency = options.maxConcurrency ?? budget.maxConcurrency;
    this.retryDelayMs = options.retryDelayMs ?? 5000;
    this.loader = options.loader ?? defaultBrowserLoader;
  }

  setBudgetProfile(profile: TileBudgetProfile): void {
    this.maxEntries = Math.max(1, Math.round(profile.maxEntries));
    this.maxConcurrency = Math.max(1, Math.round(profile.maxConcurrency));
    this.evictIfNeeded();
    this.drainQueue();
  }

  beginFrame(): void {
    this.frame += 1;
  }

  /** Returns cached drawable (refreshing LRU) or null if not yet loaded. */
  get(layer: DziLayerSpec, level: number, col: number, row: number): TileDrawable | null {
    const key = tileKey(layer.id, level, col, row);
    const entry = this.entries.get(key);
    if (!entry) return null;

    // Refresh LRU order in O(1) via Map delete + set.
    entry.lastFrame = this.frame;
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.hits += 1;
    return entry.image;
  }

  has(layer: DziLayerSpec, level: number, col: number, row: number): boolean {
    return this.entries.has(tileKey(layer.id, level, col, row));
  }

  /** Non-mutating cache read for borrowing neighbor tile border strips during baking. */
  peek(layer: DziLayerSpec, level: number, col: number, row: number): TileDrawable | null {
    return this.entries.get(tileKey(layer.id, level, col, row))?.image ?? null;
  }

  /**
   * Requests a tile to be loaded if not cached. Lower priority value loads first.
   * Returns the cached drawable immediately if already available.
   */
  request(
    layer: DziLayerSpec,
    level: number,
    col: number,
    row: number,
    priority: number,
    persistent = false
  ): TileDrawable | null {
    if (!isTilePresent(layer.presence, level, col, row)) {
      return null;
    }

    const cached = this.get(layer, level, col, row);
    if (cached) return cached;

    this.misses += 1;
    if (this.disposed) return null;

    const key = tileKey(layer.id, level, col, row);
    if (this.inflight.has(key)) return null;

    const retryAt = this.failedUntil.get(key);
    if (retryAt !== undefined && Date.now() < retryAt) {
      return null;
    }

    const pinned = level <= OVERVIEW_PIN_MAX_LEVEL;
    const existing = this.queue.get(key);
    if (existing) {
      existing.priority = Math.min(existing.priority, priority);
      existing.persistent = existing.persistent || persistent;
      existing.requestedFrame = this.frame;
    } else {
      this.queue.set(key, {
        key,
        url: tileUrl(layer, level, col, row),
        pinned,
        persistent,
        priority,
        requestedFrame: this.frame,
      });
    }

    return null;
  }

  /** Drops stale queued requests from older frames and starts highest-priority loads. */
  flushQueue(maxStaleFrames = 2): void {
    if (this.disposed || this.queue.size === 0) return;

    for (const [key, req] of this.queue) {
      if (!req.pinned && !req.persistent && this.frame - req.requestedFrame > maxStaleFrames) {
        this.queue.delete(key);
      }
    }

    this.drainQueue();
  }

  /** Queues permanent low-res overview tiles (L8 + L9, or up to `maxOverviewLevel`) so ancestor fallback is always ready. */
  prewarmOverview(layer: DziLayerSpec, maxOverviewLevel = OVERVIEW_PIN_MAX_LEVEL): void {
    const minOverview = layer.minLevel ?? OVERVIEW_BASE_LEVEL;
    const maxOverview = Math.min(layer.maxLevel, maxOverviewLevel);
    for (let level = minOverview; level <= maxOverview; level += 1) {
      const { cols, rows } = getTileGrid(layer, level);
      for (let row = 0; row < rows; row += 1) {
        for (let col = 0; col < cols; col += 1) {
          if (!isTilePresent(layer.presence, level, col, row)) continue;
          // Negative priority ensures overview tiles always load first.
          this.request(layer, level, col, row, -1000 + level * 10);
        }
      }
    }
    this.drainQueue();
  }

  /**
   * True once every present base overview tile (L8) of `layer` is either cached
   * or has already settled with an error so loading UI never hangs offline.
   */
  isOverviewReady(layer: DziLayerSpec): boolean {
    const overviewLevel = layer.minLevel ?? OVERVIEW_BASE_LEVEL;
    const { cols, rows } = getTileGrid(layer, overviewLevel);
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        if (!isTilePresent(layer.presence, overviewLevel, col, row)) continue;
        const key = tileKey(layer.id, overviewLevel, col, row);
        if (!this.entries.has(key) && !this.failedUntil.has(key)) {
          return false;
        }
      }
    }
    return true;
  }

  /** Clears cached, queued, in-flight, and failed entries for a layer (e.g. after manifest URL change). */
  invalidateLayer(layerId: string): void {
    const prefix = `${layerId}:`;
    for (const [key, controller] of this.inflight) {
      if (key.startsWith(prefix)) {
        controller.abort();
        this.inflight.delete(key);
      }
    }
    for (const key of this.queue.keys()) {
      if (key.startsWith(prefix)) this.queue.delete(key);
    }
    for (const [key, entry] of this.entries) {
      if (key.startsWith(prefix)) {
        closeDrawable(entry.image);
        this.entries.delete(key);
        this.pinnedKeys.delete(key);
      }
    }
    for (const key of this.failedUntil.keys()) {
      if (key.startsWith(prefix)) this.failedUntil.delete(key);
    }
  }

  getStats(): TileCacheStats {
    return {
      cached: this.entries.size,
      pinned: this.pinnedKeys.size,
      inflight: this.inflight.size,
      queued: this.queue.size,
      hits: this.hits,
      misses: this.misses,
    };
  }

  /** Resolves once all currently queued and in-flight tile loads finish (or on timeout). */
  waitForIdle(timeoutMs = 2000): Promise<void> {
    if (this.disposed || (this.inflight.size === 0 && this.queue.size === 0)) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, timeoutMs);
      this.idleWaiters.push(finish);
    });
  }

  dispose(): void {
    this.disposed = true;
    this.notifyIdleWaiters();
    for (const controller of this.inflight.values()) {
      controller.abort();
    }
    this.inflight.clear();
    this.queue.clear();
    for (const entry of this.entries.values()) {
      closeDrawable(entry.image);
    }
    this.entries.clear();
    this.pinnedKeys.clear();
    this.failedUntil.clear();
  }

  private drainQueue(): void {
    while (this.inflight.size < this.maxConcurrency && this.queue.size > 0) {
      let best: QueuedRequest | null = null;
      for (const req of this.queue.values()) {
        if (!best || req.priority < best.priority) {
          best = req;
        }
      }
      if (!best) break;
      this.queue.delete(best.key);
      this.startLoad(best);
    }
    if (this.inflight.size === 0 && this.queue.size === 0) {
      this.notifyIdleWaiters();
    }
  }

  private notifyIdleWaiters(): void {
    if (this.idleWaiters.length === 0) return;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const fn of waiters) fn();
  }

  private startLoad(req: QueuedRequest): void {
    const controller = new AbortController();
    this.inflight.set(req.key, controller);

    this.loader(req.url, controller.signal).then(
      (image) => {
        this.inflight.delete(req.key);
        if (this.disposed) {
          closeDrawable(image);
          return;
        }
        this.failedUntil.delete(req.key);
        this.insert(req.key, image, req.pinned);
        this.drainQueue();
      },
      () => {
        this.inflight.delete(req.key);
        if (!this.disposed) {
          this.failedUntil.set(req.key, Date.now() + this.retryDelayMs);
          this.drainQueue();
        }
      }
    );
  }

  private insert(key: string, image: TileDrawable, pinned: boolean): void {
    const existing = this.entries.get(key);
    if (existing) {
      closeDrawable(existing.image);
      this.entries.delete(key);
    }
    this.entries.set(key, {
      key,
      image,
      pinned,
      lastFrame: this.frame,
    });
    if (pinned) {
      this.pinnedKeys.add(key);
    }
    this.evictIfNeeded();
  }

  private evictIfNeeded(): void {
    const maxNonPinned = Math.max(1, this.maxEntries);
    if (this.entries.size - this.pinnedKeys.size <= maxNonPinned) return;

    for (const [key, entry] of this.entries) {
      if (this.entries.size - this.pinnedKeys.size <= maxNonPinned) break;
      if (entry.pinned) continue;
      this.entries.delete(key);
      closeDrawable(entry.image);
    }
  }
}
