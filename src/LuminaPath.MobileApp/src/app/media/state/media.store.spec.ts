import { SpyObj, createSpyObj } from 'src/app/testing/vitest-helpers';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';

import { SessionScope } from 'src/app/core/auth/services/session-scope.service';
import { RequestCache } from 'src/app/core/services/request-cache.service';
import { LiveSessionTrackerService } from 'src/app/shared/services/live-session-tracker.service';
import { MediaStore } from './media.store';
import { MediaLibraryFacade } from '../services/media-library.facade';
import { MediaModeService } from 'src/app/shared/services/media-mode.service';
import { PaginateResult } from 'src/app/core/entities/paginated-result';
import { MediaFilter } from 'src/app/core/entities/media-filter';
import { MediaItem, UserMediaEntry } from '../models/media-item.model';

function makeItem(overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id: 1,
    name: 'Item',
    description: '',
    releaseDate: null,
    genre: '',
    image: null,
    kind: 'games',
    libraryEntry: null,
    ...overrides,
  };
}

function makeEntry(overrides: Partial<UserMediaEntry> = {}): UserMediaEntry {
  return {
    id: 100,
    rating: null,
    startDate: null,
    endDate: null,
    status: 1,
    timeSpend: null,
    ...overrides,
  };
}

function pageOf(items: MediaItem[], pageIndex = 1, totalPages = 1): PaginateResult<MediaItem> {
  const result = new PaginateResult<MediaItem>();
  result.data = items;
  result.pageIndex = pageIndex;
  result.totalPages = totalPages;
  result.totalCount = items.length;
  return result;
}

function filterForPage(pageIndex: number): MediaFilter {
  const filter = new MediaFilter();
  filter.Paging.PageIndex = pageIndex;
  return filter;
}

describe('MediaStore', () => {
  let store: InstanceType<typeof MediaStore>;
  let facade: SpyObj<MediaLibraryFacade>;
  let mediaMode: MediaModeService;

  beforeEach(() => {
    localStorage.clear();
    facade = createSpyObj<MediaLibraryFacade>([
      'getAll',
      'addToLibrary',
      'updateLibraryEntry',
      'removeFromLibrary',
      'detailsRoute',
    ]);
    TestBed.configureTestingModule({
      providers: [{ provide: MediaLibraryFacade, useValue: facade }],
    });
    TestBed.inject(SessionScope).open('account-a', false);
    TestBed.inject(RequestCache).openScope('account-a');
    store = TestBed.inject(MediaStore);
    mediaMode = TestBed.inject(MediaModeService);
  });

  describe('loadCatalog', () => {
    it('populates entities and pagination from the first page', async () => {
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 1 }), makeItem({ id: 2 })], 1, 3)));

      await store.loadCatalog();

      expect(store.items().map((item) => item.id)).toEqual([1, 2]);
      expect(store.page()).toBe(1);
      expect(store.totalPages()).toBe(3);
      expect(store.isLoading()).toBe(false);
      expect(store.loadedKind()).toBe('games');
    });

    it('keeps server totals per query through appends, removals and offline restoration', async () => {
      const mine = new MediaFilter();
      mine.Ownership = 'mine';
      const owned = makeItem({ id: 1, libraryEntry: makeEntry() });
      facade.getAll.mockReturnValue(of({ ...pageOf([owned], 1, 3), totalCount: 53 }));
      await store.loadCatalog(mine);
      expect(store.totalCount()).toBe(53);
      mine.Paging.PageIndex = 2;
      facade.getAll.mockReturnValue(of({ ...pageOf([{ ...owned, id: 2 }], 2, 3), totalCount: 54 }));
      await store.loadNextPage(mine);
      expect(store.totalCount()).toBe(54);
      facade.removeFromLibrary.mockReturnValue(of(void 0));
      await store.removeFromLibrary(100, 1);
      expect(store.totalCount()).toBe(53);

      facade.getAll.mockReturnValue(of(pageOf([])));
      await store.loadCatalog();
      expect(store.totalCount()).toBe(0);
      store.clear();
      expect(store.totalCount()).toBeNull();
      facade.getAll.mockReturnValue(throwError(() => new Error('offline')));
      mine.Paging.PageIndex = 1;
      await store.loadCatalog(mine);
      expect(store.totalCount()).toBe(53);
      expect(store.page()).toBe(2);
    });

    it('keeps the catalog total stable when ownership changes', async () => {
      facade.getAll.mockReturnValue(of({ ...pageOf([makeItem()]), totalCount: 100 }));
      await store.loadCatalog();
      store.setLibraryEntry(1, makeEntry());
      expect(store.totalCount()).toBe(100);
      store.removeItem(1);
      expect(store.totalCount()).toBe(99);
    });

    it('replaces entities on a subsequent call', async () => {
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 1 })])));
      await store.loadCatalog();
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 2 })])));
      await store.loadCatalog();

      expect(store.items().map((item) => item.id)).toEqual([2]);
    });

    it('records an error and stops loading when the facade fails', async () => {
      facade.getAll.mockReturnValue(throwError(() => new Error('boom')));

      await store.loadCatalog();

      expect(store.error()).toBe('Games could not be loaded.');
      expect(store.isLoading()).toBe(false);
    });
  });

  describe('request ordering and query isolation', () => {
    it('resets entities immediately and ignores a response from a previous account', async () => {
      facade.getAll.mockReturnValueOnce(of(pageOf([makeItem({ id: 1 })])));
      await store.loadCatalog();
      const delayed = new Subject<PaginateResult<MediaItem>>();
      facade.getAll.mockReturnValueOnce(delayed);
      const previous = store.loadCatalog();

      TestBed.inject(SessionScope).open('account-b', false);
      expect(store.items()).toEqual([]);
      expect(store.matchesCatalog()).toBe(false);

      delayed.next(pageOf([makeItem({ id: 2 })]));
      await previous;
      expect(store.items()).toEqual([]);
    });
    it('retains the previous rows without caching them as a new query and cancels obsolete HTTP subscriptions', async () => {
      facade.getAll.mockReturnValueOnce(of(pageOf([makeItem({ id: 1 })], 1, 2)));
      await store.loadCatalog();
      const old = new Subject<PaginateResult<MediaItem>>();
      facade.getAll.mockReturnValueOnce(old);
      const query = new MediaFilter();
      query.SearchString = 'old';
      const earlier = store.loadCatalog(query);
      expect(old.observed).toBe(true);
      expect(store.isLoading()).toBe(false);
      expect(store.isRefreshing()).toBe(true);
      expect(store.showingPrevious()).toBe(true);
      expect(store.items()[0].id).toBe(1);
      await store.loadNextPage(Object.assign(filterForPage(2), { SearchString: 'old' }));
      expect(facade.getAll).toHaveBeenCalledTimes(2);

      facade.getAll.mockReturnValueOnce(of(pageOf([makeItem({ id: 3 })])));
      const latest = store.loadCatalog(Object.assign(new MediaFilter(), { SearchString: 'fresh' }));
      expect(old.observed).toBe(false);
      await Promise.all([earlier, latest]);
      expect(store.showingPrevious()).toBe(false);
      expect(store.items()[0].id).toBe(3);
      store.clear();
      facade.getAll.mockReturnValueOnce(throwError(() => new Error('offline')));
      await store.loadCatalog(query);
      expect(store.items()).toEqual([]);
    });

    it('never retains catalog results when switching to personal library filters', async () => {
      facade.getAll.mockReturnValueOnce(of(pageOf([makeItem()])));
      await store.loadCatalog();
      const next = new Subject<PaginateResult<MediaItem>>();
      facade.getAll.mockReturnValueOnce(next);
      const request = store.loadCatalog(Object.assign(new MediaFilter(), { Ownership: 'mine' }));
      expect(store.items()).toEqual([]);
      expect(store.isLoading()).toBe(true);
      store.clear();
      expect(next.observed).toBe(false);
      await request;
    });

    it('keeps newer search results when an older request finishes last', async () => {
      const old = new Subject<PaginateResult<MediaItem>>();
      const fresh = new Subject<PaginateResult<MediaItem>>();
      facade.getAll.mockReturnValueOnce(old).mockReturnValueOnce(fresh);
      const oldRequest = store.loadCatalog();
      const filter = new MediaFilter();
      filter.SearchString = 'new';
      const newRequest = store.loadCatalog(filter);
      fresh.next(pageOf([makeItem({ id: 2 })]));
      await newRequest;
      old.next(pageOf([makeItem({ id: 1 })]));
      await oldRequest;
      expect(store.items().map(item => item.id)).toEqual([2]);
      expect(store.isLoading()).toBe(false);
    });

    it('ignores old failures while a newer query is still loading', async () => {
      const old = new Subject<PaginateResult<MediaItem>>();
      const fresh = new Subject<PaginateResult<MediaItem>>();
      facade.getAll.mockReturnValueOnce(old).mockReturnValueOnce(fresh);
      const oldRequest = store.loadCatalog();
      const newRequest = store.loadCatalog();
      old.error(new Error('old failure'));
      await oldRequest;
      expect(store.isLoading()).toBe(true);
      expect(store.error()).toBeNull();
      fresh.next(pageOf([]));
      await newRequest;
    });

    it('never paints a response from the media mode left in Browse', async () => {
      const games = new Subject<PaginateResult<MediaItem>>();
      facade.getAll.mockReturnValue(games);
      const gamesRequest = store.loadCatalog();
      mediaMode.select('animes');
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 2, kind: 'animes' })])));
      await store.loadCatalog();
      games.next(pageOf([]));
      await gamesRequest;
      expect(store.loadedKind()).toBe('animes');
      expect(store.items().map(item => item.id)).toEqual([2]);
    });

    it('does not reuse another filter’s empty cache when returning to the full library', async () => {
      const filter = new MediaFilter();
      filter.SearchString = 'no matches';
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 1 })])));
      await store.loadCatalog();
      facade.getAll.mockReturnValue(of(pageOf([])));
      await store.loadCatalog(filter);
      store.clear();
      facade.getAll.mockReturnValue(throwError(() => new Error('offline')));
      await store.loadCatalog();
      expect(store.items().map(item => item.id)).toEqual([1]);
      expect(store.error()).toBeNull();
    });

    it('discards an old next-page result after filters change', async () => {
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 1 })], 1, 2)));
      await store.loadCatalog();
      const nextPage = new Subject<PaginateResult<MediaItem>>();
      facade.getAll.mockReturnValue(nextPage);
      const more = store.loadNextPage(filterForPage(2));
      const filter = new MediaFilter();
      filter.SearchString = 'different';
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 3 })])));
      await store.loadCatalog(filter);
      nextPage.next(pageOf([makeItem({ id: 2 })], 2, 2));
      await more;
      expect(store.items().map(item => item.id)).toEqual([3]);
      expect(store.page()).toBe(1);
    });

    it('does not apply a game entry to a movie with the same id', () => {
      store.upsertItem(makeItem({ id: 1, kind: 'movies' }));
      store.setLibraryEntry(1, makeEntry(), 'games');
      expect(store.items()[0].libraryEntry).toBeNull();
    });
  });

  describe('loadNextPage', () => {
    it('joins a pending prefetch and only publishes it on demand', async () => {
      const second = new Subject<PaginateResult<MediaItem>>();
      facade.getAll.mockReturnValueOnce(of(pageOf([makeItem()], 1, 2))).mockReturnValueOnce(second);
      await store.loadCatalog();
      store.prefetchNextPage(filterForPage(2));
      store.prefetchNextPage(filterForPage(2));
      expect(store.isLoading()).toBe(false);
      expect(store.page()).toBe(1);
      const more = store.loadNextPage(filterForPage(2));
      second.next(pageOf([makeItem({ id: 2 })], 2, 2));
      await more;
      expect(store.items().map(item => item.id)).toEqual([1, 2]);
      expect(facade.getAll).toHaveBeenCalledTimes(2);
    });

    it('silently retries a failed speculative fetch on demand', async () => {
      facade.getAll.mockReturnValueOnce(of(pageOf([makeItem()], 1, 2)))
        .mockReturnValueOnce(throwError(() => new Error('offline')))
        .mockReturnValueOnce(of(pageOf([makeItem({ id: 2 })], 2, 2)));
      await store.loadCatalog();
      store.prefetchNextPage(filterForPage(2));
      await store.loadNextPage(filterForPage(2));
      expect(store.page()).toBe(2);
      expect(store.error()).toBeNull();
      expect(facade.getAll).toHaveBeenCalledTimes(3);
    });

    it('cancels speculative requests on filter and account changes', async () => {
      const old = new Subject<PaginateResult<MediaItem>>();
      const next = new Subject<PaginateResult<MediaItem>>();
      const page = of(pageOf([makeItem()], 1, 2));
      facade.getAll.mockReturnValueOnce(page).mockReturnValueOnce(old)
        .mockReturnValueOnce(page).mockReturnValueOnce(next);
      await store.loadCatalog();
      store.prefetchNextPage(filterForPage(2));
      expect(old.observed).toBe(true);
      await store.loadCatalog(Object.assign(new MediaFilter(), { SearchString: 'new' }));
      expect(old.observed).toBe(false);
      store.prefetchNextPage(Object.assign(filterForPage(2), { SearchString: 'new' }));
      expect(next.observed).toBe(true);
      TestBed.inject(SessionScope).close();
      expect(next.observed).toBe(false);
      expect(store.items()).toEqual([]);
    });

    it('appends new entities to the cache', async () => {
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 1 })], 1, 2)));
      await store.loadCatalog();
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 2 })], 2, 2)));

      await store.loadNextPage(filterForPage(2));

      expect(store.items().map((item) => item.id)).toEqual([1, 2]);
      expect(store.page()).toBe(2);
    });

    it('is a no-op when there are no more pages', async () => {
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 1 })], 1, 1)));
      await store.loadCatalog();
      facade.getAll.mockClear();

      await store.loadNextPage(filterForPage(2));

      expect(facade.getAll).not.toHaveBeenCalled();
    });
  });

  describe('addToLibrary', () => {
    beforeEach(async () => {
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 1 })])));
      await store.loadCatalog();
    });

    it('patches the cached entity with the returned libraryEntry', async () => {
      const persisted = makeEntry({ id: 200, status: 2 });
      facade.addToLibrary.mockReturnValue(of(persisted));

      await store.addToLibrary(1, { status: 2, timeSpend: null });

      expect(store.items()[0].libraryEntry).toBe(persisted);
      expect(store.libraryItems().length).toBe(1);
      expect(store.isMutating()).toBe(false);
    });

    it('records an error and rethrows on failure', async () => {
      facade.addToLibrary.mockReturnValue(throwError(() => ({ error: 'duplicate' })));

      await expect(store.addToLibrary(1, { status: 1, timeSpend: null })).rejects.toBeDefined();

      expect(store.error()).toBe('duplicate');
      expect(store.isMutating()).toBe(false);
      expect(store.items()[0].libraryEntry).toBeNull();
    });
  });

  describe('updateLibraryEntry', () => {
    beforeEach(async () => {
      facade.getAll.mockReturnValue(
        of(pageOf([makeItem({ id: 1, libraryEntry: makeEntry({ id: 100, status: 1 }) })])),
      );
      await store.loadCatalog();
    });

    it('patches the cached entity with the updated libraryEntry', async () => {
      const persisted = makeEntry({ id: 100, status: 3 });
      facade.updateLibraryEntry.mockReturnValue(of(persisted));

      await store.updateLibraryEntry(100, 1, { status: 3, timeSpend: null });

      expect(store.items()[0].libraryEntry).toBe(persisted);
      expect(store.items()[0].libraryEntry?.status).toBe(3);
    });
  });

  describe('removeFromLibrary', () => {
    beforeEach(async () => {
      facade.getAll.mockReturnValue(
        of(pageOf([makeItem({ id: 1, libraryEntry: makeEntry({ id: 100, status: 1 }) })])),
      );
      await store.loadCatalog();
    });

    it('clears the cached library entry but keeps the catalog item', async () => {
      facade.removeFromLibrary.mockReturnValue(of(void 0));

      await store.removeFromLibrary(100, 1);

      expect(facade.removeFromLibrary).toHaveBeenCalledWith(100);
      expect(store.items()[0].id).toBe(1);
      expect(store.items()[0].libraryEntry).toBeNull();
      expect(store.catalogOnlyItems().map((item) => item.id)).toEqual([1]);
    });
  });

  describe('upsertItem', () => {
    it('adds new items when the cache is empty', () => {
      store.upsertItem(makeItem({ id: 5, name: 'Five' }));

      expect(store.items().map((item) => item.id)).toEqual([5]);
      expect(store.loadedKind()).toBe('games');
    });

    it('replaces existing items by id', () => {
      store.upsertItem(makeItem({ id: 5, name: 'old' }));
      store.upsertItem(makeItem({ id: 5, name: 'new' }));

      expect(store.items()).toEqual([expect.objectContaining({ id: 5, name: 'new' })]);
    });

    it('clears the cache when the kind changes', () => {
      store.upsertItem(makeItem({ id: 1, kind: 'games' }));
      store.upsertItem(makeItem({ id: 2, kind: 'animes' }));

      expect(store.items().map((item) => item.id)).toEqual([2]);
      expect(store.loadedKind()).toBe('animes');
    });
  });

  describe('setLibraryEntry', () => {
    it('refreshes a retained list after a priority change on another page', async () => {
      const filter = new MediaFilter();
      filter.Priorities = [1];
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ libraryEntry: makeEntry({ priority: 1 }) })])));
      await store.loadCatalog(filter);
      expect(store.matchesCatalog(filter)).toBe(true);
      store.setLibraryEntry(1, makeEntry({ priority: 4 }), 'games');
      expect(store.matchesCatalog(filter)).toBe(false);
    });

    it('patches only the libraryEntry on a cached item', () => {
      store.upsertItem(makeItem({ id: 5, name: 'Five' }));
      const entry = makeEntry({ id: 50 });

      store.setLibraryEntry(5, entry);

      expect(store.items()[0].libraryEntry).toBe(entry);
      expect(store.items()[0].name).toBe('Five');
    });

    it('is a no-op when the item is not cached', () => {
      store.setLibraryEntry(99, makeEntry({ id: 1 }));

      expect(store.items()).toEqual([]);
    });
  });

  describe('removeItem and findById', () => {
    it('evicts deleted children, stale searches and live sessions without touching other kinds', async () => {
      const cache = TestBed.inject(RequestCache);
      const tracker = TestBed.inject(LiveSessionTrackerService);
      const games = [makeItem({ id: 1 }), makeItem({ id: 2 }), makeItem({ id: 3 })];
      facade.getAll.mockReturnValue(of(pageOf(games)));
      await store.loadCatalog();
      cache.set('library:query:games:old-filter', games);
      cache.set('media:games:1', games[0]);
      cache.set('media:games:2', games[1]);
      cache.set('media:movies:1', 'movie');
      tracker.start({ gameId: 2, myGameId: 22, gameName: 'DLC', startedAt: new Date().toISOString(), notes: '' });
      store.removeItem(1, 'games', [2]);
      expect(store.items()).toEqual([games[2]]);
      expect(store.totalCount()).toBe(1);
      expect(tracker.get(2)).toBeNull();
      expect(cache.get('media:games:1')).toBeUndefined();
      expect(cache.get('media:games:2')).toBeUndefined();
      expect(cache.get('media:movies:1')).toBe('movie');
      expect(cache.get('library:query:games:old-filter')).toBeUndefined();
      store.clear();
      facade.getAll.mockReturnValue(throwError(() => new Error('offline')));
      await store.loadCatalog();
      expect(store.items()).toEqual([games[2]]);
    });

    it('ignores a late response from a list refresh started before deletion', async () => {
      facade.getAll.mockReturnValueOnce(of(pageOf([makeItem()])));
      await store.loadCatalog();
      const stale = new Subject<PaginateResult<MediaItem>>();
      facade.getAll.mockReturnValueOnce(stale);
      const loading = store.loadCatalog();
      store.removeItem(1, 'games');
      stale.next(pageOf([makeItem()]));
      await loading;
      expect(store.items()).toEqual([]);
      expect(store.needsRefresh()).toBe(true);
      expect(store.isRefreshing()).toBe(false);
      facade.getAll.mockReturnValueOnce(of(pageOf([])));
      await store.loadCatalog();
      expect(store.needsRefresh()).toBe(false);
    });

    it('invalidates a deep-linked title and its parent even after switching media kinds', async () => {
      const cache = TestBed.inject(RequestCache);
      cache.set('media:series:1', 'season');
      cache.set('media:series:2', 'parent');
      cache.set('library:list:series', ['season']);
      cache.set('library:collection:series', { total: 1 });
      const item = makeItem({ id: 1, libraryEntry: makeEntry() });
      facade.getAll.mockReturnValue(of(pageOf([item])));
      await store.loadCatalog();
      store.removeItem(1, 'series', [], 2);
      expect(store.items()).toEqual([item]);
      expect(store.totalCount()).toBe(1);
      expect(cache.get('media:series:1')).toBeUndefined();
      expect(cache.get('media:series:2')).toBeUndefined();
      expect(cache.get('library:list:series')).toBeUndefined();
      expect(cache.get('library:collection:series')).toBeUndefined();
    });

    it('removeItem drops the entity', () => {
      store.upsertItem(makeItem({ id: 5 }));
      store.upsertItem(makeItem({ id: 6 }));

      store.removeItem(5);

      expect(store.items().map((item) => item.id)).toEqual([6]);
    });

    it('findById returns the cached item or undefined', () => {
      store.upsertItem(makeItem({ id: 5, name: 'Five' }));

      expect(store.findById(5)?.name).toBe('Five');
      expect(store.findById(999)).toBeUndefined();
    });
  });

  describe('clear', () => {
    it('resets entities and state flags', async () => {
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 1 })], 1, 3)));
      await store.loadCatalog();

      store.clear();

      expect(store.items()).toEqual([]);
      expect(store.loadedKind()).toBeNull();
      expect(store.page()).toBe(0);
      expect(store.totalPages()).toBe(0);
      expect(store.error()).toBeNull();
    });
  });

  describe('mode switching', () => {
    it('clears the cache when MediaModeService changes mode', async () => {
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 1 })])));
      await store.loadCatalog();
      expect(store.items().length).toBe(1);
      expect(store.loadedKind()).toBe('games');

      mediaMode.select('animes');
      TestBed.flushEffects();

      expect(store.items()).toEqual([]);
      expect(store.loadedKind()).toBeNull();
    });
  });

  describe('computed views', () => {
    it('libraryItems returns only items with a libraryEntry', () => {
      store.upsertItem(makeItem({ id: 1, libraryEntry: makeEntry({ id: 10 }) }));
      store.upsertItem(makeItem({ id: 2, libraryEntry: null }));

      expect(store.libraryItems().map((item) => item.id)).toEqual([1]);
      expect(store.catalogOnlyItems().map((item) => item.id)).toEqual([2]);
    });

    it('hasMorePages reflects pagination state', async () => {
      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 1 })], 1, 3)));
      await store.loadCatalog();
      expect(store.hasMorePages()).toBe(true);

      facade.getAll.mockReturnValue(of(pageOf([makeItem({ id: 1 })], 1, 1)));
      await store.loadCatalog();
      expect(store.hasMorePages()).toBe(false);
    });

    it('isEmpty tracks whether the entity collection has any items', () => {
      expect(store.isEmpty()).toBe(true);
      store.upsertItem(makeItem({ id: 1 }));
      expect(store.isEmpty()).toBe(false);
    });
  });
});
