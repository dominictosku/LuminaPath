import { computed, DestroyRef, effect, inject, untracked } from '@angular/core';
import { signalStore, withComputed, withHooks, withMethods, withState, patchState } from '@ngrx/signals';
import {
  setAllEntities,
  removeEntities,
  updateEntity,
  upsertEntity,
  upsertEntities,
  withEntities,
} from '@ngrx/signals/entities';
import { firstValueFrom, Subject, takeUntil } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SessionScope } from 'src/app/core/auth/services/session-scope.service';
import { MediaFilter } from 'src/app/core/entities/media-filter';
import { MediaModeService } from 'src/app/shared/services/media-mode.service';
import { RequestCache } from 'src/app/shared/services/request-cache.service';
import { LiveSessionTrackerService } from 'src/app/shared/services/live-session-tracker.service';
import { extractErrorMessage } from 'src/app/shared/utils/extract-error';
import {
  LibraryEntryDetails,
  MediaItem,
  MediaKind,
  UserMediaEntry,
} from '../models/media-item.model';
import { MediaLibraryFacade } from '../services/media-library.facade';

/**
 * In-memory cache of MediaItems shared between the library page and the
 * per-kind detail pages. Mutations made through this store (or pushed in
 * via setLibraryEntry / upsertItem) propagate to every reader without a
 * refetch.
 *
 * Scope: holds items for ONE media kind at a time (the currently selected
 * media mode). Switching modes clears the cache. Detail-page upserts that
 * cross kinds also clear.
 */

interface CatalogSnapshot {
  items: MediaItem[];
  page: number;
  totalPages: number;
  totalCount: number | null;
}

interface MediaListState {
  loadedKind: MediaKind | null;
  isLoading: boolean;
  isRefreshing: boolean;
  showingPrevious: boolean;
  needsRefresh: boolean;
  collectionRevision: number;
  isMutating: boolean;
  error: string | null;
  page: number;
  totalPages: number;
  totalCount: number | null;
}

const initialMediaState: MediaListState = {
  loadedKind: null,
  isLoading: false,
  isRefreshing: false,
  showingPrevious: false,
  needsRefresh: false,
  collectionRevision: 0,
  isMutating: false,
  error: null,
  page: 0,
  totalPages: 0,
  totalCount: null,
};

export const MediaStore = signalStore(
  { providedIn: 'root' },
  withState(initialMediaState),
  withEntities<MediaItem>(),
  withComputed((store) => ({
    items: computed(() => store.entities()),
    libraryItems: computed(() => store.entities().filter((item) => item.libraryEntry != null)),
    catalogOnlyItems: computed(() => store.entities().filter((item) => item.libraryEntry == null)),
    hasMorePages: computed(() => store.page() > 0 && store.page() < store.totalPages()),
    isEmpty: computed(() => store.entities().length === 0),
  })),
  withMethods((store) => {
    const facade = inject(MediaLibraryFacade);
    const mediaMode = inject(MediaModeService);
    const cache = inject(RequestCache);
    const liveSessions = inject(LiveSessionTrackerService);
    let requestRevision = 0;
    let sessionRevision = 0;
    inject(SessionScope).changed$.pipe(takeUntilDestroyed()).subscribe(() => {
      sessionRevision++;
      clear();
    });
    // While filters refresh, the visible rows still belong to the previous
    // snapshot. Never append to it or save it under the requested key.
    let activeQuery: string | null = null;
    let visibleQuery: string | null = null;
    const cancelRead = new Subject<void>();
    const cancelAhead = new Subject<void>();
    const fetchPage = (filter?: MediaFilter, stop = cancelRead) =>
      firstValueFrom(facade.getAll(filter).pipe(takeUntil(stop)), { defaultValue: null });
    let ahead: { index: number; request: ReturnType<typeof fetchPage> } | null = null;

    function discardAhead(): void {
      ahead = null;
      cancelAhead.next();
    }

    function cancelPending(): void {
      ++requestRevision;
      cancelRead.next();
      discardAhead();
    }
    inject(DestroyRef).onDestroy(cancelPending);
    let activeOwnership = 'all';
    let activeFilter: MediaFilter | undefined;
    const queryKey = (kind: MediaKind, filter = new MediaFilter()) =>
      `library:query:${kind}:${JSON.stringify({ ...filter, Paging: { ...filter.Paging, PageIndex: 1 } })}`;
    const isCurrentRequest = (revision: number, kind: MediaKind) =>
      revision === requestRevision && store.loadedKind() === kind && mediaMode.mode().id === kind;

    /** Library mutations affect both the dashboard's library count + featured
     *  items and the statistic page's owned-item derivations. Expire both. */
    function invalidateDerivedCaches(): void {
      discardAhead();
      cache.invalidate(/^(home|statistic|library:collection):/);
      patchState(store, state => ({ collectionRevision: state.collectionRevision + 1 }));
    }

    /** Cache key for the persisted list of items for a given media kind.
     *  Lives in RequestCache → IndexedDB so the list paints from cache on
     *  cold launch / when offline. */
    const listCacheKey = (kind: MediaKind) => `library:list:${kind}`;

    function invalidateSnapshots(kind: MediaKind, ...ids: (number | null | undefined)[]): void {
      for (const id of ids) {
        if (id) cache.invalidate(`media:${kind}:${id}`);
      }
      cache.invalidate(`library:query:${kind}`);
      cache.invalidate(listCacheKey(kind));
    }

    // A pending response can resurrect a deleted title. Removing a row also
    // shifts the offsets of every subsequent server page.
    function requestRefresh(): void {
      cancelPending();
      activeQuery = null;
      patchState(store, { needsRefresh: true, isLoading: false, isRefreshing: false });
    }

    function affectsResults(previous: UserMediaEntry, next: UserMediaEntry): boolean {
      if (!activeFilter) return false;
      const { Priorities, SortBy, Status, MediaStatus, SmartFilter } = activeFilter;
      if (previous.priority !== next.priority && (Priorities.length || SortBy.startsWith('priority-'))) return true;
      if (previous.rating !== next.rating && SortBy === 'rating-desc') return true;
      if (previous.status !== next.status && (Status != null || MediaStatus != null || SmartFilter !== 'none')) return true;
      const progressChanged = previous.timeSpend !== next.timeSpend
        || (previous.currentEpisode ?? null) !== (next.currentEpisode ?? null)
        || (previous.currentWatchTimeMinutes ?? null) !== (next.currentWatchTimeMinutes ?? null);
      return progressChanged && (SmartFilter !== 'none' || ['tracked-desc', 'remaining-asc', 'best-finish'].includes(SortBy));
    }

    function libraryEntryRemoved(mediaId: number, kind: MediaKind, parentId?: number | null): void {
      invalidateSnapshots(kind, mediaId, parentId);
      if (kind === 'games') liveSessions.clear(mediaId);
      if (store.loadedKind() === kind) {
        if (store.isLoading() || store.isRefreshing() || (activeOwnership !== 'all' && store.hasMorePages())) {
          requestRefresh();
        }
        patchEntry(mediaId, { libraryEntry: null });
      }
      invalidateDerivedCaches();
    }

    function libraryEntryChanged(kind: MediaKind, mediaId: number, parentId?: number | null, refresh = false): void {
      invalidateSnapshots(kind, mediaId, parentId);
      if (store.loadedKind() === kind) {
        // An entry added from a deep link may not have a row to patch.
        const missing = activeOwnership === 'mine' && !store.entityMap()[mediaId];
        if (refresh || missing || store.isLoading() || store.isRefreshing()) requestRefresh();
      }
      invalidateDerivedCaches();
    }

    function ensureKind(kind: MediaKind): void {
      if (store.loadedKind() === kind) return;
      cancelPending();
      activeQuery = visibleQuery = null;
      activeFilter = undefined;
      // Hydrate from cache so cross-page detail navigation (and offline
      // deep-links into /library/<kind>/:id) finds items via findById
      // without waiting for a network refetch.
      const cached = cache.get<MediaItem[]>(listCacheKey(kind));
      patchState(store, setAllEntities<MediaItem>(cached ?? []), {
        ...initialMediaState,
        loadedKind: kind,
      });
    }

    function patchEntry(mediaId: number, changes: Pick<MediaItem, 'libraryEntry'>): void {
      const previous = store.entityMap()[mediaId];
      if (!previous) return;
      if (previous.libraryEntry && changes.libraryEntry && affectsResults(previous.libraryEntry, changes.libraryEntry)) {
        requestRefresh();
      }
      const change = Number(!!changes.libraryEntry) - Number(!!previous.libraryEntry);
      const delta = activeOwnership === 'mine' ? change : activeOwnership === 'catalog' ? -change : 0;
      const total = store.totalCount();
      patchState(store, updateEntity<MediaItem>({ id: mediaId, changes }), {
        totalCount: total === null ? null : Math.max(0, total + delta),
      });
      persistCurrentList();
    }

    /** Re-save the current list to the persistent cache so that offline
     *  reads see the latest mutations. Cheap: one fire-and-forget IDB
     *  put per call. Only persists when we have a loaded kind. */
    function persistCurrentList(): void {
      const kind = store.loadedKind();
      if (!kind) return;
      cache.set(listCacheKey(kind), store.entities());
      if (visibleQuery && store.page() > 0) {
        cache.set<CatalogSnapshot>(visibleQuery, {
          items: store.entities(), page: store.page(), totalPages: store.totalPages(), totalCount: store.totalCount(),
        });
      }
    }

    function clear(): void {
      cancelPending();
      activeQuery = visibleQuery = null;
      activeFilter = undefined;
      patchState(store, setAllEntities<MediaItem>([]), { ...initialMediaState });
    }

    function canAppend(filter: MediaFilter): boolean {
      return store.hasMorePages() && !store.isLoading() && !store.isRefreshing()
        && activeQuery === visibleQuery && activeQuery === queryKey(mediaMode.mode().id, filter)
        && filter.Paging.PageIndex === store.page() + 1;
    }

    const extractError = (error: unknown) => extractErrorMessage(error, 'Operation failed.');

    return {
      // -----------------------------------------------------------------------
      // Library-page operations: mode-bound, route through the facade.
      // -----------------------------------------------------------------------

      /** Whether the current list belongs to these filters, including an in-flight request. */
      matchesCatalog(filter?: MediaFilter): boolean {
        const kind = mediaMode.mode().id;
        return store.loadedKind() === kind && activeQuery === queryKey(kind, filter);
      },

      /** Replace the list; cache entries are scoped to both media kind and filters. */
      async loadCatalog(filter?: MediaFilter): Promise<void> {
        const mode = mediaMode.mode();
        const kind = mode.id;
        ensureKind(kind);
        const key = queryKey(kind, filter);
        const cached = cache.get<CatalogSnapshot>(key);
        const ownership = filter?.Ownership ?? 'all';
        const hasCurrent = visibleQuery === key && store.page() > 0;
        const hadCached = hasCurrent || !!cached;
        const retain = !hadCached && !!visibleQuery && activeOwnership === ownership && store.entities().length > 0;
        cancelPending();
        const revision = requestRevision;
        activeQuery = key;
        activeFilter = filter;
        activeOwnership = ownership;
        if (!hasCurrent && !retain) {
          visibleQuery = cached ? key : null;
          patchState(store, setAllEntities<MediaItem>(cached?.items ?? []), {
            page: cached?.page ?? 0, totalPages: cached?.totalPages ?? 0, totalCount: cached?.totalCount ?? null,
          });
        }
        patchState(store, {
          isLoading: !hadCached && !retain, isRefreshing: hadCached || retain, showingPrevious: retain, needsRefresh: false, error: null,
        });
        try {
          const page = await fetchPage(filter);
          if (!page || !isCurrentRequest(revision, kind)) return;
          visibleQuery = key;
          patchState(store, setAllEntities<MediaItem>(page.data ?? []), {
            isLoading: false, isRefreshing: false, showingPrevious: false,
            page: page.pageIndex ?? 1,
            totalPages: page.totalPages ?? 1,
            totalCount: page.totalCount ?? null,
          });
          persistCurrentList();
        } catch {
          if (!isCurrentRequest(revision, kind)) return;
          activeQuery = visibleQuery;
          patchState(store, {
            isLoading: false, isRefreshing: false,
            error: hadCached ? null : `${mode.label} could not be loaded.`,
          });
        }
      },

      /** One speculative page per query. Never publish it until infinite scroll asks. */
      prefetchNextPage(filter: MediaFilter): void {
        if (ahead || !canAppend(filter)) return;
        const request = fetchPage(filter, cancelAhead).catch(() => {
          if (ahead?.request === request) ahead = null;
          return null;
        });
        ahead = { index: filter.Paging.PageIndex, request };
      },

      /** Append only if this response still belongs to the current query. */
      async loadNextPage(filter: MediaFilter): Promise<void> {
        const mode = mediaMode.mode();
        const kind = mode.id;
        if (!canAppend(filter)) return;
        const revision = ++requestRevision;
        const pending = ahead;
        ahead = null;
        patchState(store, { isLoading: true, error: null });
        try {
          const warmed = pending?.index === filter.Paging.PageIndex ? await pending.request : null;
          if (!isCurrentRequest(revision, kind)) return;
          const page = warmed ?? await fetchPage(filter);
          if (!page || !isCurrentRequest(revision, kind)) return;
          patchState(store, upsertEntities<MediaItem>(page.data ?? []), {
            isLoading: false,
            page: page.pageIndex ?? store.page() + 1,
            totalPages: page.totalPages ?? store.totalPages(),
            totalCount: page.totalCount ?? store.totalCount(),
          });
          persistCurrentList();
        } catch {
          if (!isCurrentRequest(revision, kind)) return;
          patchState(store, {
            isLoading: false,
            error: `More ${mode.label.toLowerCase()} could not be loaded.`,
          });
        }
      },

      /** Add the catalog item to the user's library and patch the cached entity. */
      async addToLibrary(mediaId: number, details: LibraryEntryDetails): Promise<UserMediaEntry> {
        const kind = mediaMode.mode().id;
        const session = sessionRevision;
        patchState(store, { isMutating: true, error: null });
        try {
          const entry = await firstValueFrom(facade.addToLibrary(mediaId, details));
          if (session !== sessionRevision) return entry;
          libraryEntryChanged(kind, mediaId);
          if (store.loadedKind() === kind) patchEntry(mediaId, { libraryEntry: entry });
          patchState(store, { isMutating: false });
          return entry;
        } catch (error) {
          if (session === sessionRevision) patchState(store, { isMutating: false, error: extractError(error) });
          throw error;
        }
      },

      /** Update an existing library entry and patch the cached entity. */
      async updateLibraryEntry(
        libraryEntryId: number,
        mediaId: number,
        details: LibraryEntryDetails,
      ): Promise<UserMediaEntry> {
        const kind = mediaMode.mode().id;
        const session = sessionRevision;
        patchState(store, { isMutating: true, error: null });
        try {
          const entry = await firstValueFrom(
            facade.updateLibraryEntry(libraryEntryId, mediaId, details),
          );
          if (session !== sessionRevision) return entry;
          libraryEntryChanged(kind, mediaId);
          if (store.loadedKind() === kind) patchEntry(mediaId, { libraryEntry: entry });
          patchState(store, { isMutating: false });
          return entry;
        } catch (error) {
          if (session === sessionRevision) patchState(store, { isMutating: false, error: extractError(error) });
          throw error;
        }
      },

      /** Remove an item from the user's personal library and keep the catalog card visible. */
      async removeFromLibrary(libraryEntryId: number, mediaId: number): Promise<void> {
        const kind = mediaMode.mode().id;
        const session = sessionRevision;
        patchState(store, { isMutating: true, error: null });
        try {
          await firstValueFrom(facade.removeFromLibrary(libraryEntryId));
          if (session !== sessionRevision) return;
          libraryEntryRemoved(mediaId, kind);
          patchState(store, { isMutating: false });
        } catch (error) {
          if (session === sessionRevision) patchState(store, { isMutating: false, error: extractError(error) });
          throw error;
        }
      },

      // -----------------------------------------------------------------------
      // Detail-page cache hooks: no service call, just keep the cache in sync.
      // Use these from per-kind detail pages that own their typed services.
      // -----------------------------------------------------------------------

      /** Upsert a MediaItem. Crossing media kinds clears the cache first. */
      upsertItem(item: MediaItem): void {
        ensureKind(item.kind);
        discardAhead();
        patchState(store, upsertEntity<MediaItem>(item));
        persistCurrentList();
      },

      /** Replace just the libraryEntry on a cached item. No-op if not cached.
       *  Always invalidates derived caches — the per-kind detail pages call
       *  this after a successful add/update/remove via their own services. */
      setLibraryEntry(mediaId: number, entry: UserMediaEntry | null, kind?: MediaKind): void {
        if (!kind || store.loadedKind() === kind) {
          patchEntry(mediaId, { libraryEntry: entry });
        }
        invalidateDerivedCaches();
      },

      libraryEntryRemoved,
      libraryEntryChanged,

      catalogEdited(kind: MediaKind, ...ids: (number | null | undefined)[]): void {
        invalidateSnapshots(kind, ...ids);
        if (store.loadedKind() === kind) requestRefresh();
        invalidateDerivedCaches();
      },

      /** Remove the catalog title and any children deleted by the server's cascade. */
      removeItem(mediaId: number, kind = store.loadedKind(), childIds: number[] = [], parentId?: number | null): void {
        if (!kind) return;
        const ids = [mediaId, ...childIds];
        invalidateSnapshots(kind, ...ids, parentId);
        if (kind === 'games') ids.forEach(id => liveSessions.clear(id));
        invalidateDerivedCaches();
        if (store.loadedKind() !== kind) return;
        if (store.isLoading() || store.isRefreshing() || store.hasMorePages()) requestRefresh();
        const total = store.totalCount();
        const counted = ids.filter(id => {
          const item = store.entityMap()[id];
          return item && (activeOwnership === 'mine' ? !!item.libraryEntry
            : activeOwnership === 'catalog' ? !item.libraryEntry : true);
        }).length;
        patchState(store, removeEntities(ids), {
          totalCount: total === null ? null : Math.max(0, total - counted),
        });
        persistCurrentList();
      },

      /** Synchronous O(1) lookup. Returns undefined if the item isn't cached. */
      findById(mediaId: number): MediaItem | undefined {
        return store.entityMap()[mediaId];
      },

      clear,
    };
  }),
  withHooks({
    onInit(store) {
      const mediaMode = inject(MediaModeService);
      effect(() => {
        const kind = mediaMode.mode().id;
        untracked(() => {
          const loaded = store.loadedKind();
          if (loaded !== null && loaded !== kind) store.clear();
        });
      });
    },
  }),
);
