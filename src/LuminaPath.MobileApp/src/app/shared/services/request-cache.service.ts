import { Injectable } from '@angular/core';
import { idbAll, idbClear, idbDelete, idbSet } from './idb';

interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

/** Account- and server-scoped view snapshots for stale-while-revalidate and offline reads. */
@Injectable({ providedIn: 'root' })
export class RequestCache {
  /** Default freshness window. Override via `isFresh(key, ms)` per call site. */
  static readonly DEFAULT_TTL_MS = 60_000;
  /** Cap stored snapshots to prevent unbounded memory/IndexedDB growth from unique search filters. */
  static readonly MAX_ENTRIES = 100;

  private readonly entries = new Map<string, CacheEntry<unknown>>();
  private prefix: string | null = null;
  private revision = 0;
  private hydratePromise: Promise<void> | null = null;

  openScope(owner: string | null): void {
    const prefix = owner === null ? null : `v2:${encodeURIComponent(owner)}:`;
    if (this.prefix === prefix) return;
    this.prefix = prefix;
    this.resetMemory();
  }

  private resetMemory(): void {
    this.revision++;
    this.entries.clear();
    this.hydratePromise = null;
  }

  /** Sync read. Returns the cached value regardless of age, or undefined. */
  get<T>(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    // Refresh insertion order for LRU eviction.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.data as T;
  }

  /**
   * True if `key` is cached AND was fetched within the last `maxAgeMs`.
   * Callers use this to decide whether to skip a background refetch when
   * pull-to-refresh wasn't explicitly requested.
   */
  isFresh(key: string, maxAgeMs: number = RequestCache.DEFAULT_TTL_MS): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    return Date.now() - entry.fetchedAt < maxAgeMs;
  }

  /** Store (or replace) a snapshot. Stamps fetchedAt to now and persists. */
  set<T>(key: string, data: T): void {
    if (this.prefix === null) return;
    const fetchedAt = Date.now();
    this.entries.delete(key);
    this.entries.set(key, { data, fetchedAt });
    this.evictOverflow();
    // Persist async; never block the caller. Errors are swallowed in idb.ts.
    void idbSet(this.prefix + key, data, fetchedAt);
  }

  private evictOverflow(): void {
    while (this.entries.size > RequestCache.MAX_ENTRIES) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
      void idbDelete(this.prefix + oldestKey);
    }
  }

  /** Drop one or many entries. String form matches by exact key or `prefix:*`. */
  invalidate(pattern: string | RegExp): void {
    const prefix = this.prefix;
    if (prefix === null) return;
    const matches = typeof pattern === 'string'
      ? (key: string) => key === pattern || key.startsWith(pattern + ':')
      : (key: string) => pattern.test(key);
    for (const key of [...this.entries.keys()]) {
      if (matches(key)) {
        this.entries.delete(key);
        void idbDelete(prefix + key);
      }
    }
  }

  /** Wipe this account's snapshots and reject any hydration already in progress. */
  async clear(): Promise<void> {
    const prefix = this.prefix;
    this.resetMemory();
    if (prefix !== null) await idbClear(prefix);
  }

  /** Load only the active account's snapshots. Legacy unscoped entries are never read. */
  hydrate(): Promise<void> {
    if (this.hydratePromise) return this.hydratePromise;
    const prefix = this.prefix;
    if (prefix === null) return Promise.resolve();
    const revision = this.revision;
    this.hydratePromise = idbAll(prefix).then((entries) => {
      if (revision !== this.revision) return;
      for (const { key, data, fetchedAt } of entries) {
        const localKey = key.slice(prefix.length);
        if (!this.entries.has(localKey)) this.entries.set(localKey, { data, fetchedAt });
      }
      this.evictOverflow();
    });
    return this.hydratePromise;
  }
}
