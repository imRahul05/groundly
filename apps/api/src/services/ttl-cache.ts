export interface TtlCacheOptions {
  maxEntries: number;
  ttlMs: number;
  now?: () => number;
}

export interface TtlCacheStats {
  size: number;
  hits: number;
  misses: number;
}

export interface TtlCache<V> {
  get: (key: string) => V | undefined;
  set: (key: string, value: V) => void;
  delete: (key: string) => boolean;
  deleteByPrefix: (prefix: string) => number;
  clear: () => void;
  stats: () => TtlCacheStats;
}

interface CacheEntry<V> {
  value: V;
  expiresAt: number;
}

/**
 * Lightweight, functional in-memory LRU cache with per-entry TTL expiration
 * and prefix-based invalidation (for tenant/user-scoped cache invalidation).
 */
export function createTtlCache<V>(options: TtlCacheOptions): TtlCache<V> {
  const { maxEntries, ttlMs } = options;
  const now = options.now ?? Date.now;
  const store = new Map<string, CacheEntry<V>>();
  let hits = 0;
  let misses = 0;

  function get(key: string): V | undefined {
    const entry = store.get(key);
    if (!entry) {
      misses += 1;
      return undefined;
    }
    if (entry.expiresAt <= now()) {
      store.delete(key);
      misses += 1;
      return undefined;
    }
    // Promote to most-recently-used.
    store.delete(key);
    store.set(key, entry);
    hits += 1;
    return entry.value;
  }

  function set(key: string, value: V): void {
    if (maxEntries <= 0 || ttlMs <= 0) return;
    if (store.has(key)) {
      store.delete(key);
    } else if (store.size >= maxEntries) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) {
        store.delete(oldestKey);
      }
    }
    store.set(key, { value, expiresAt: now() + ttlMs });
  }

  function remove(key: string): boolean {
    return store.delete(key);
  }

  function deleteByPrefix(prefix: string): number {
    let removed = 0;
    for (const key of store.keys()) {
      if (key.startsWith(prefix)) {
        store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  function clear(): void {
    store.clear();
    hits = 0;
    misses = 0;
  }

  function stats(): TtlCacheStats {
    return { size: store.size, hits, misses };
  }

  return {
    get,
    set,
    delete: remove,
    deleteByPrefix,
    clear,
    stats,
  };
}
