import { SpyObj, createSpyObj, flushMicrotasks } from 'src/app/testing/vitest-helpers';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular/standalone';
import { BehaviorSubject, Observable, Subject, of, throwError } from 'rxjs';
import { signal } from '@angular/core';

import { MediaModeService } from 'src/app/shared/services/media-mode.service';
import { LibraryQueryService } from 'src/app/media/services/library-query.service';
import { MediaStore } from 'src/app/media/state/media.store';
import { LibraryPage } from './library.page';
import { ReleaseNotificationService } from 'src/app/shared/services/release-notification.service';
import { DataExportService } from 'src/app/shared/services/data-export.service';
import { PaginateResult } from 'src/app/core/entities/paginated-result';
import { MediaLibraryFacade } from 'src/app/media/services/media-library.facade';
import { MediaItem, UserMediaEntry } from 'src/app/media/models/media-item.model';
import { GameStatus } from 'src/app/media/models/library-status.model';
import { GameService } from 'src/app/media/services/game.service';
import { AnimeService } from 'src/app/media/services/anime.service';
import { SeriesService } from 'src/app/media/services/series.service';
import { AuthService } from 'src/app/core/auth/services/auth.service';
import { Game } from 'src/app/media/models/games.model';
import { Anime } from 'src/app/media/models/anime.model';
import { Series } from 'src/app/media/models/series.model';

function makeGame(overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id: 0,
    name: '',
    description: '',
    releaseDate: null,
    genre: '',
    image: null,
    kind: 'games',
    libraryEntry: null,
    platforms: 0,
    playtime: 0,
    ...overrides,
  };
}

function makeEntry(overrides: Partial<UserMediaEntry> = {}): UserMediaEntry {
  return {
    id: 0,
    rating: null,
    startDate: null,
    endDate: null,
    status: 1,
    timeSpend: 0,
    ...overrides,
  };
}

function pageOf(games: MediaItem[], pageIndex = 1, totalPages = 1): PaginateResult<MediaItem> {
  const result = new PaginateResult<MediaItem>();
  result.data = games;
  result.pageIndex = pageIndex;
  result.totalPages = totalPages;
  result.totalCount = games.length;
  return result;
}

describe('LibraryPage', () => {
  let queryParams: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let component: LibraryPage;
  let fixture: ComponentFixture<LibraryPage>;

  let mediaLibrary: SpyObj<MediaLibraryFacade>;
  let releaseNotifications: SpyObj<ReleaseNotificationService>;
  let dataExport: SpyObj<DataExportService>;
  let router: SpyObj<Router>;
  let gameService: SpyObj<GameService>;
  let animeService: SpyObj<AnimeService>;
  let seriesService: SpyObj<SeriesService>;
  let authIsAdmin: ReturnType<typeof signal<boolean>>;

  beforeEach(() => {
    localStorage.clear();
  });

  async function configure(getAllResponse: Observable<PaginateResult<MediaItem>>, discover = false) {
    queryParams = new BehaviorSubject(convertToParamMap({}));
    mediaLibrary = createSpyObj<MediaLibraryFacade>([
      'getAll',
      'get',
      'addToLibrary',
      'updateLibraryEntry',
      'removeFromLibrary',
      'detailsRoute',
    ]);
    releaseNotifications = createSpyObj<ReleaseNotificationService>(['syncForGames'],
    );
    dataExport = createSpyObj<DataExportService>(['downloadJson', 'downloadLibraryWorkbook'],
    );
    router = createSpyObj<Router>(['navigate']);

    mediaLibrary.getAll.mockReturnValue(getAllResponse);
    mediaLibrary.removeFromLibrary.mockReturnValue(of(void 0));
    mediaLibrary.detailsRoute.mockImplementation((item) => ['/library', item.kind, item.id]);
    releaseNotifications.syncForGames.mockResolvedValue();
    dataExport.downloadLibraryWorkbook.mockReturnValue(of({
      blob: new Blob(['xlsx'], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      fileName: 'LuminaLibrary.xlsx',
    }));
    router.navigate.mockResolvedValue(true);

    // Catalog services for the admin create flow — stubs by default so the
    // page can construct; individual tests opt in to behavior they need.
    gameService = createSpyObj<GameService>(['post']);
    animeService = createSpyObj<AnimeService>(['post']);
    seriesService = createSpyObj<SeriesService>(['post']);
    gameService.post.mockReturnValue(of(new Game()));
    animeService.post.mockReturnValue(of(new Anime()));
    seriesService.post.mockReturnValue(of(new Series()));

    // Default: not an admin. Tests that need the create button flip this
    // before the relevant assertions.
    authIsAdmin = signal(false);
    const authStub = {
      isAdmin: authIsAdmin.asReadonly(),
      isAuthenticated: signal(true).asReadonly(),
      roles: signal<readonly string[]>([]).asReadonly(),
      canEditCatalog: signal(false).asReadonly(),
    } as unknown as AuthService;

    TestBed.configureTestingModule({
      imports: [LibraryPage],
      providers: [
        provideIonicAngular(),
        { provide: MediaLibraryFacade, useValue: mediaLibrary },
        { provide: LibraryQueryService, useValue: { collection: () => of(null) } },
        { provide: ReleaseNotificationService, useValue: releaseNotifications },
        { provide: DataExportService, useValue: dataExport },
        { provide: Router, useValue: router },
        { provide: ActivatedRoute, useValue: {
          queryParamMap: queryParams.asObservable(),
          snapshot: { data: { discover }, get queryParamMap() { return queryParams.value; } },
        } },
        { provide: GameService, useValue: gameService },
        { provide: AnimeService, useValue: animeService },
        { provide: SeriesService, useValue: seriesService },
        { provide: AuthService, useValue: authStub },
      ],
    });
    TestBed.overrideComponent(LibraryPage, { set: { template: '', imports: [] } });
    await TestBed.compileComponents();

    fixture = TestBed.createComponent(LibraryPage);
    component = fixture.componentInstance;
  }

  it('loads games on init and clears the loading flag', async () => {
    const games = [
      makeGame({ id: 1, name: 'Apex Legends', libraryEntry: makeEntry({ id: 10 }) }),
      makeGame({ id: 2, name: 'Baldurs Gate', libraryEntry: makeEntry({ id: 20 }) }),
    ];
    await configure(of(pageOf(games)));

    fixture.detectChanges(); // triggers ngOnInit
    await flushMicrotasks();

    expect(mediaLibrary.getAll).toHaveBeenCalledTimes(1);
    expect(component.items.length).toBe(2);
    expect(component.filteredItems().length).toBe(2);
    expect(component.isLoading).toBe(false);
    expect(component.errorMessage).toBe('');
  });

  it('uses the full query count and changes layouts without reloading titles', async () => {
    const games = [makeGame({ id: 1, libraryEntry: makeEntry() })];
    await configure(of({ ...pageOf(games, 1, 5), totalCount: 101 }));
    fixture.detectChanges();
    await flushMicrotasks();
    TestBed.flushEffects();
    expect(component.resultTitle).toBe('101 games');
    component.viewMode = 'table';
    expect(component.filteredItems()).toHaveLength(1);
    expect(mediaLibrary.getAll).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('luminapath.library.layout')).toBe('table');

    component.searchTerm = 'specific';
    mediaLibrary.getAll.mockReturnValue(of(pageOf(games)));
    component.applyFilters();
    await flushMicrotasks();
    TestBed.flushEffects();
    expect(component.resultTitle).toBe('1 game');
    expect(component.viewMode).toBe('table');
  });

  it('loads and appends the next page when infinite scroll fires', async () => {
    const pageOne = [makeGame({ id: 1, name: 'Apex Legends', libraryEntry: makeEntry({ id: 10 }) })];
    const pageTwo = [makeGame({ id: 2, name: 'Baldurs Gate', libraryEntry: makeEntry({ id: 20 }) })];
    await configure(of(pageOf(pageOne, 1, 2)));
    mediaLibrary.getAll
      .mockReturnValueOnce(of(pageOf(pageOne, 1, 2)))
      .mockReturnValueOnce(of(pageOf(pageTwo, 2, 2)));
    fixture.detectChanges();
    await flushMicrotasks();
    TestBed.flushEffects();

    const complete = vi.fn();
    component.loadMoreMedia({ target: { complete } } as unknown as CustomEvent);
    await flushMicrotasks();
    TestBed.flushEffects();

    expect(mediaLibrary.getAll).toHaveBeenCalledTimes(2);
    expect(component.items.map((game) => game.id)).toEqual([1, 2]);
    expect(component.filteredItems().map((game) => game.id)).toEqual([1, 2]);
    expect(component.hasMorePages).toBe(false);
    expect(complete).toHaveBeenCalled();
  });

  it('reloads from the first page with a custom release-date range', async () => {
    await configure(of(pageOf([])));
    fixture.detectChanges();

    component.releaseDateFilter = 'custom';
    component.releaseDateFrom = '2024-01-15';
    component.releaseDateTo = '2024-02-20';
    component.onCustomReleaseDateChange();

    expect(mediaLibrary.getAll).toHaveBeenCalledTimes(2);
    const filter = mediaLibrary.getAll.mock.lastCall![0];
    expect(filter?.Paging.PageIndex).toBe(1);
    expect(filter?.From).toBe('2024-01-15');
    expect(filter?.To).toBe('2024-02-21');
  });

  it('clearing filters reloads when a server-side release-date filter was active', async () => {
    await configure(of(pageOf([])));
    fixture.detectChanges();

    component.releaseDateFilter = 'upcoming';
    component.clearFilters();

    expect(component.releaseDateFilter).toBe('all');
    expect(mediaLibrary.getAll).toHaveBeenCalledTimes(2);
  });

  it('shows an error message when the games request fails', async () => {
    await configure(throwError(() => new Error('boom')));

    fixture.detectChanges();
    await flushMicrotasks();

    expect(component.items).toEqual([]);
    expect(component.filteredItems()).toEqual([]);
    expect(component.errorMessage).toBe('Games could not be loaded.');
    expect(component.isLoading).toBe(false);
  });

  it('reloads from the first page with ownership and search filters', async () => {
    const owned = makeGame({
      id: 1,
      name: 'Owned Game',
      libraryEntry: makeEntry({ id: 10, status: 2 }),
    });
    const catalog = makeGame({ id: 2, name: 'Catalog Game' });
    await configure(of(pageOf([owned, catalog])));
    fixture.detectChanges();

    component.ownershipFilter = 'mine';
    component.applyFilters();
    let filter = mediaLibrary.getAll.mock.lastCall![0];
    expect(filter?.Paging.PageIndex).toBe(1);
    expect(filter?.Ownership).toBe('mine');

    component.ownershipFilter = 'catalog';
    component.applyFilters();
    filter = mediaLibrary.getAll.mock.lastCall![0];
    expect(filter?.Ownership).toBe('catalog');

    component.ownershipFilter = 'all';
    component.searchTerm = 'catalog';
    component.applyFilters();
    filter = mediaLibrary.getAll.mock.lastCall![0];
    expect(filter?.Ownership).toBe('all');
    expect(filter?.SearchString).toBe('catalog');
  });

  it('sends smart filters to the server', async () => {
    const shortGame = makeGame({
      id: 1,
      name: 'Tiny Quest',
      playtime: 8,
      libraryEntry: makeEntry({ id: 11, status: GameStatus.Planned, timeSpend: 0 }),
    });
    const stalledGame = makeGame({
      id: 2,
      name: 'Old Epic',
      playtime: 50,
      libraryEntry: makeEntry({ id: 12, status: GameStatus.OnHold, timeSpend: 7 }),
    });
    const activeGame = makeGame({
      id: 3,
      name: 'Current Run',
      playtime: 30,
      libraryEntry: makeEntry({ id: 13, status: GameStatus.Playing, timeSpend: 6 }),
    });
    await configure(of(pageOf([shortGame, stalledGame, activeGame])));
    fixture.detectChanges();

    component.setSmartFilter('short');
    let filter = mediaLibrary.getAll.mock.lastCall![0];
    expect(filter?.SmartFilter).toBe('short');
    expect(filter?.Paging.PageIndex).toBe(1);

    component.setSmartFilter('abandoned');
    filter = mediaLibrary.getAll.mock.lastCall![0];
    expect(filter?.SmartFilter).toBe('abandoned');
  });

  it('sends sort modes to the server', async () => {
    const shorter = makeGame({
      id: 1,
      name: 'Shorter',
      releaseDate: '2024-01-01',
      playtime: 8,
      libraryEntry: makeEntry({ id: 11, rating: 6, status: GameStatus.Playing, timeSpend: 2 }),
    });
    const longer = makeGame({
      id: 2,
      name: 'Longer',
      releaseDate: '2025-01-01',
      playtime: 40,
      libraryEntry: makeEntry({ id: 12, rating: 9, status: GameStatus.Playing, timeSpend: 5 }),
    });
    await configure(of(pageOf([shorter, longer])));
    fixture.detectChanges();

    component.sortMode = 'remaining-asc';
    component.applyFilters();
    let filter = mediaLibrary.getAll.mock.lastCall![0];
    expect(filter?.SortBy).toBe('remaining-asc');

    component.sortMode = 'rating-desc';
    component.applyFilters();
    filter = mediaLibrary.getAll.mock.lastCall![0];
    expect(filter?.SortBy).toBe('rating-desc');

    component.sortMode = 'release-desc';
    component.applyFilters();
    filter = mediaLibrary.getAll.mock.lastCall![0];
    expect(filter?.SortBy).toBe('release-desc');
  });

  it('saves and applies library filter presets', async () => {
    await configure(of(pageOf([])));
    fixture.detectChanges();

    component.searchTerm = 'metroidvania';
    component.ownershipFilter = 'mine';
    component.sortMode = 'rating-desc';
    component.smartFilter = 'short';
    component.presetName = 'Short gems';
    component.saveCurrentPreset();

    expect(component.savedPresets.length).toBe(1);
    component.clearFilters(false);
    component.applyPreset(component.savedPresets[0]);

    expect(component.searchTerm).toBe('metroidvania');
    expect(component.ownershipFilter).toBe('mine');
    expect(component.sortMode).toBe('rating-desc');
    expect(component.smartFilter).toBe('short');
    expect(mediaLibrary.getAll).toHaveBeenCalledTimes(2);
  });

  it('combines priority filters with ordering, saves them in a preset and resets them', async () => {
    await configure(of(pageOf([])));
    fixture.detectChanges();
    component.priorities = [0, 1];
    component.applyFilters();
    expect(component.priorities).toEqual([0, 1]);
    expect(component.hasActiveFilters).toBe(true);
    expect(mediaLibrary.getAll.mock.lastCall![0]?.Priorities).toEqual([0, 1]);
    component.sortMode = 'priority-desc';
    component.presetName = 'Priority selection';
    component.saveCurrentPreset();
    component.clearFilters(false);
    expect(component.priorities).toEqual([]);
    component.applyPreset(component.savedPresets[0]);
    expect(mediaLibrary.getAll.mock.lastCall![0]).toMatchObject({
      Priorities: [0, 1], SortBy: 'priority-desc', Paging: { PageIndex: 1 },
    });
    component.applyPreset({ ...component.savedPresets[0], priorities: undefined });
    expect(component.priorities).toEqual([]);
  });

  it('saveEntry calls addToLibrary for a catalog game and updates state on success', async () => {
    const game = makeGame({ id: 7, name: 'Hades' });
    await configure(of(pageOf([game])));
    fixture.detectChanges();

    const persistedMyGame = makeEntry({
      id: 99,
      status: 1,
      timeSpend: 5,
    });
    mediaLibrary.addToLibrary.mockReturnValue(of(persistedMyGame));

    component.openEntryDialog(game);
    component.entryForm = {
      status: 1,
      timeSpend: 5,
      rating: null,
      startDate: '',
      endDate: '',
      currentEpisode: null,
    };

    component.saveEntry();
    await flushMicrotasks();

    expect(mediaLibrary.addToLibrary).toHaveBeenCalledWith(7, {
      status: 1,
      timeSpend: 5,
      rating: null,
      startDate: null,
      endDate: null,
      currentEpisode: null,
    });
    expect(mediaLibrary.updateLibraryEntry).not.toHaveBeenCalled();
    expect(component.successMessage).toBe('Hades was added to your game list.');
    expect(component.isAddDialogOpen).toBe(false);
    expect(component.isAdding(game)).toBe(false);
  });

  it('saveEntry routes to updateLibraryEntry when the game is already owned', async () => {
    const existing = makeEntry({ id: 99, status: 1 });
    const game = makeGame({ id: 7, name: 'Hades', libraryEntry: existing });
    await configure(of(pageOf([game])));
    fixture.detectChanges();

    const updated = makeEntry({ id: 99, status: 2 });
    mediaLibrary.updateLibraryEntry.mockReturnValue(of(updated));

    component.openEntryDialog(game);
    component.entryForm = {
      status: 2,
      timeSpend: 0,
      rating: null,
      startDate: '',
      endDate: '',
      currentEpisode: null,
    };

    component.saveEntry();
    await flushMicrotasks();

    expect(mediaLibrary.updateLibraryEntry).toHaveBeenCalledWith(99, 7, {
      status: 2,
      timeSpend: 0,
      rating: null,
      startDate: null,
      endDate: null,
      currentEpisode: null,
    });
    expect(mediaLibrary.addToLibrary).not.toHaveBeenCalled();
    expect(component.successMessage).toBe('Hades was saved.');
  });

  it('saveEntry surfaces backend duplicate-error messages', async () => {
    const game = makeGame({ id: 7, name: 'Hades' });
    await configure(of(pageOf([game])));
    fixture.detectChanges();

    mediaLibrary.addToLibrary.mockReturnValue(
      throwError(() => ({ error: 'This is game already added' })),
    );

    component.openEntryDialog(game);
    component.saveEntry();
    await flushMicrotasks();

    expect(component.errorMessage).toBe('This is game already added');
    expect(component.isAdding(game)).toBe(false);
    // Dialog remains open so the user can correct or close manually.
    expect(component.isAddDialogOpen).toBe(true);
  });

  it('refreshes the filtered list when a status change moves the title out of it', async () => {
    const item = makeGame({ id: 7, libraryEntry: makeEntry({ id: 9, status: GameStatus.Playing }) });
    await configure(of(pageOf([item])));
    component.statusFilter = String(GameStatus.Playing);
    fixture.detectChanges();
    await fixture.whenStable();
    mediaLibrary.getAll.mockReturnValue(of(pageOf([])));
    mediaLibrary.updateLibraryEntry.mockReturnValue(of(makeEntry({ id: 9, status: GameStatus.Completed })));
    component.openEntryDialog(item);
    component.entryForm.status = GameStatus.Completed;
    await component.saveEntry();
    await fixture.whenStable();
    expect(mediaLibrary.getAll).toHaveBeenCalledTimes(2);
    expect(mediaLibrary.getAll.mock.lastCall![0]?.Status).toBe(GameStatus.Playing);
    expect(component.filteredItems()).toEqual([]);
    expect(component.resultCount).toBe(0);
  });

  it('refills the current query after a removal shifts an unloaded page boundary', async () => {
    const item = makeGame({ id: 7, libraryEntry: makeEntry({ id: 9 }) });
    const next = makeGame({ id: 8, libraryEntry: makeEntry({ id: 10 }) });
    await configure(of({ ...pageOf([item], 1, 2), totalCount: 2 }));
    component.searchTerm = 'trail';
    fixture.detectChanges();
    await fixture.whenStable();
    mediaLibrary.getAll.mockReturnValue(of(pageOf([next])));
    TestBed.inject(MediaStore).libraryEntryRemoved(item.id, 'games');
    await fixture.whenStable();
    expect(mediaLibrary.getAll.mock.lastCall![0]?.SearchString).toBe('trail');
    expect(component.filteredItems()).toEqual([next]);
    expect(component.hasMorePages).toBe(false);
  });

  it('saveEntry ignores re-entry while a request is in-flight', async () => {
    const game = makeGame({ id: 7, name: 'Hades' });
    await configure(of(pageOf([game])));
    fixture.detectChanges();

    mediaLibrary.addToLibrary.mockReturnValue(new Observable<UserMediaEntry>(() => {}));

    component.openEntryDialog(game);
    component.saveEntry();
    component.saveEntry();

    expect(mediaLibrary.addToLibrary).toHaveBeenCalledTimes(1);
  });

  it('does not call any mutating service when no game is selected', async () => {
    await configure(of(pageOf([])));
    fixture.detectChanges();

    component.saveEntry();

    expect(mediaLibrary.addToLibrary).not.toHaveBeenCalled();
    expect(mediaLibrary.updateLibraryEntry).not.toHaveBeenCalled();
  });

  it('bulkUpdateStatus updates selected library entries while preserving entry data', async () => {
    const first = makeGame({
      id: 7,
      name: 'Hades',
      libraryEntry: makeEntry({
        id: 99,
        status: GameStatus.Planned,
        timeSpend: 12.5,
        rating: 9,
        startDate: '2026-05-01',
      }),
    });
    const second = makeGame({
      id: 8,
      name: 'Celeste',
      libraryEntry: makeEntry({
        id: 100,
        status: GameStatus.OnHold,
        timeSpend: 3,
        rating: 10,
      }),
    });
    await configure(of(pageOf([first, second])));
    fixture.detectChanges();
    await fixture.whenStable();
    TestBed.flushEffects();
    mediaLibrary.updateLibraryEntry.mockImplementation((libraryEntryId, _mediaId, details) =>
      of(makeEntry({ id: libraryEntryId, status: details.status, timeSpend: details.timeSpend })),
    );

    component.bulk.toggleItemSelection(first);
    component.bulk.toggleItemSelection(second);
    component.bulk.setBulkStatus(GameStatus.Playing);
    await component.bulk.bulkUpdateStatus();
    TestBed.flushEffects();

    expect(mediaLibrary.updateLibraryEntry).toHaveBeenCalledTimes(2);
    expect(mediaLibrary.updateLibraryEntry).toHaveBeenCalledWith(99, 7, expect.objectContaining({
      status: GameStatus.Playing,
      timeSpend: 12.5,
      rating: 9,
      startDate: '2026-05-01',
    }));
    expect(mediaLibrary.updateLibraryEntry).toHaveBeenCalledWith(100, 8, expect.objectContaining({
      status: GameStatus.Playing,
      timeSpend: 3,
      rating: 10,
    }));
    expect(component.bulk.selectedCount).toBe(0);
    expect(component.successMessage).toBe('2 games updated.');
  });

  it('bulkRemoveFromLibrary hides removed titles from the personal library', async () => {
    const owned = makeGame({
      id: 7,
      name: 'Hades',
      libraryEntry: makeEntry({ id: 99, status: GameStatus.Completed }),
    });
    const catalog = makeGame({ id: 8, name: 'Catalog Only' });
    await configure(of(pageOf([owned, catalog])));
    fixture.detectChanges();
    await fixture.whenStable();
    TestBed.flushEffects();

    component.bulk.toggleSelectionMode();
    component.bulk.toggleItemSelection(owned);
    component.bulk.toggleItemSelection(catalog);
    await component.bulk.bulkRemoveFromLibrary();
    TestBed.flushEffects();

    expect(mediaLibrary.removeFromLibrary).toHaveBeenCalledWith(99);
    expect(component.items.find((game) => game.id === 7)?.libraryEntry).toBeNull();
    expect(component.items.find((game) => game.id === 8)).toBeTruthy();
    expect(component.successMessage).toBe('1 game removed from your library.');
    expect(component.filteredItems()).toEqual([]);
    expect(component.bulk.selectionMode).toBe(false);
  });

  it('never applies pending bulk removals to the next media type', async () => {
    const first = makeGame({ id: 1, libraryEntry: makeEntry({ id: 11 }) });
    const second = makeGame({ id: 2, libraryEntry: makeEntry({ id: 12 }) });
    await configure(of(pageOf([first, second])));
    fixture.detectChanges();
    await fixture.whenStable();
    TestBed.flushEffects();
    component.bulk.selectVisible();
    expect(component.bulk.selectedCount).toBe(2);
    const pending = new Subject<void>();
    mediaLibrary.removeFromLibrary.mockReturnValue(pending);
    const removal = component.bulk.bulkRemoveFromLibrary();
    TestBed.inject(MediaModeService).select('movies');
    pending.next();
    await removal;
    expect(mediaLibrary.removeFromLibrary).toHaveBeenCalledExactlyOnceWith(11);
  });

  it('Add media navigates to the full catalog without changing Library filters', async () => {
    await configure(of(pageOf([])));
    fixture.detectChanges();
    await flushMicrotasks();
    component.browseMedia();
    expect(component.ownershipFilter).toBe('mine');
    expect(router.navigate).toHaveBeenCalledWith(['/discover']);
  });

  it('defaults and resets Library to saved titles', async () => {
    await configure(of(pageOf([])));
    fixture.detectChanges();
    await flushMicrotasks();
    expect(mediaLibrary.getAll.mock.lastCall![0]?.Ownership).toBe('mine');
    component.clearFilters();
    expect(mediaLibrary.getAll.mock.lastCall![0]?.Ownership).toBe('mine');
  });

  it('defaults and resets Discover to the full catalog', async () => {
    await configure(of(pageOf([])), true);
    fixture.detectChanges();
    await flushMicrotasks();
    expect(component.isDiscover).toBe(true);
    expect(mediaLibrary.getAll.mock.lastCall![0]?.Ownership).toBe('all');
    component.clearFilters();
    expect(mediaLibrary.getAll.mock.lastCall![0]?.Ownership).toBe('all');
  });

  it('loads tracking details outside the current page and closes them on browser Back', async () => {
    await configure(of(pageOf([])));
    mediaLibrary.get.mockReturnValue(of(makeGame({ id: 42, libraryEntry: makeEntry({ id: 8 }) })));
    fixture.detectChanges();
    await flushMicrotasks();
    queryParams.next(convertToParamMap({ mediaKind: 'games', editMediaId: '42' }));
    await flushMicrotasks();
    expect(mediaLibrary.get).toHaveBeenCalledWith(42, 'games');
    expect(component.selectedItem?.id).toBe(42);
    expect(component.isAddDialogOpen).toBe(true);
    queryParams.next(convertToParamMap({}));
    expect(component.isAddDialogOpen).toBe(false);
  });

  it('cancels a pending tracking lookup when a different detail opens', async () => {
    const delayed = new Subject<MediaItem>();
    await configure(of(pageOf([])));
    mediaLibrary.get.mockReturnValue(delayed);
    fixture.detectChanges();

    queryParams.next(convertToParamMap({ mediaKind: 'games', editMediaId: '42' }));
    queryParams.next(convertToParamMap({ mediaKind: 'games', mediaId: '7' }));
    delayed.next(makeGame({ id: 42 }));
    await flushMicrotasks();

    expect(component.details.active()).toEqual({ kind: 'games', id: 7 });
    expect(component.isAddDialogOpen).toBe(false);
    expect(component.selectedItem).toBeNull();
  });

  it('replaces a tracking link with details in one navigation', async () => {
    await configure(of(pageOf([])));
    const game = makeGame({ id: 42, libraryEntry: makeEntry({ id: 8 }) });
    mediaLibrary.get.mockReturnValue(of(game));
    fixture.detectChanges();
    queryParams.next(convertToParamMap({ mediaKind: 'games', editMediaId: '42' }));
    await flushMicrotasks();
    component.openDetails(game);
    expect(component.isAddDialogOpen).toBe(false);
    expect(component.selectedItem).toBeNull();
    expect(router.navigate).toHaveBeenCalledExactlyOnceWith(['/library'], {
      queryParams: { mediaKind: 'games', mediaId: 42, editMediaId: null }, queryParamsHandling: 'merge', replaceUrl: true,
    });
  });

  it('ignores a tracking response after browser Back', async () => {
    await configure(of(pageOf([])));
    const response = new Subject<MediaItem>();
    mediaLibrary.get.mockReturnValue(response);
    fixture.detectChanges();
    await flushMicrotasks();
    queryParams.next(convertToParamMap({ mediaKind: 'games', editMediaId: '42' }));
    queryParams.next(convertToParamMap({}));
    response.next(makeGame({ id: 42, libraryEntry: makeEntry({ id: 42 }) }));
    await flushMicrotasks();
    expect(component.isAddDialogOpen).toBe(false);
  });

  it('opens details through query state without reloading the list or clearing filters', async () => {
    await configure(of(pageOf([makeGame({ id: 42, libraryEntry: makeEntry({ id: 42 }) })])));
    fixture.detectChanges();
    await flushMicrotasks();
    component.searchTerm = 'Hades';
    const calls = mediaLibrary.getAll.mock.calls.length;
    component.openDetails(makeGame({ id: 42, name: 'Hades' }));
    expect(router.navigate).toHaveBeenCalledWith(['/library'], {
      queryParams: { mediaKind: 'games', mediaId: 42, editMediaId: null }, queryParamsHandling: 'merge', replaceUrl: false,
    });
    queryParams.next(convertToParamMap({ mediaKind: 'games', mediaId: '42' }));
    fixture.detectChanges();
    await flushMicrotasks();
    expect(component.details.active()).toEqual({ kind: 'games', id: 42 });
    expect(component.details.isOpen()).toBe(true);
    expect(component.searchTerm).toBe('Hades');
    expect(mediaLibrary.getAll.mock.calls.length).toBe(calls);
  });

  it('keeps detail contents mounted until the exit animation completes', async () => {
    await configure(of(pageOf([])));
    fixture.detectChanges();
    queryParams.next(convertToParamMap({ mediaKind: 'games', mediaId: '42' }));
    component.details.close();
    expect(component.details.isOpen()).toBe(false);
    expect(component.details.active()).toEqual({ kind: 'games', id: 42 });
    component.details.didDismiss();
    expect(component.details.active()).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(['/library'], {
      queryParams: { mediaKind: null, mediaId: null, editMediaId: null }, queryParamsHandling: 'merge', replaceUrl: true,
    });
  });

  it('ignores dismissal events bubbling from the nested catalog editor', async () => {
    await configure(of(pageOf([])));
    fixture.detectChanges();
    queryParams.next(convertToParamMap({ mediaKind: 'games', mediaId: '42' }));
    const outer = document.createElement('div');
    const editor = document.createElement('div');
    outer.append(editor);
    outer.addEventListener('willDismiss', event => component.details.willDismiss(event));
    outer.addEventListener('didDismiss', event => component.details.didDismiss(event));
    editor.dispatchEvent(new Event('willDismiss', { bubbles: true }));
    editor.dispatchEvent(new Event('didDismiss', { bubbles: true }));
    expect(component.details.active()).toEqual({ kind: 'games', id: 42 });
    expect(component.details.isOpen()).toBe(true);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('responds to browser Back by closing details without reloading the list', async () => {
    await configure(of(pageOf([])));
    fixture.detectChanges();
    await flushMicrotasks();
    queryParams.next(convertToParamMap({ mediaKind: 'games', mediaId: '42' }));
    queryParams.next(convertToParamMap({}));
    component.details.didDismiss();
    expect(component.details.isOpen()).toBe(false);
    expect(mediaLibrary.getAll).toHaveBeenCalledTimes(1);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('does not refetch or blank the Library when returning from Browse with a matching list', async () => {
    await configure(of(pageOf([makeGame({ id: 42, libraryEntry: makeEntry({ id: 42 }) })])));
    fixture.detectChanges();
    await flushMicrotasks();
    component.ionViewWillEnter();
    expect(mediaLibrary.getAll).toHaveBeenCalledTimes(1);
    expect(component.filteredItems().length).toBe(1);
  });

  it('recovers a cleared store on tab return without requiring Clear filters', async () => {
    await configure(of(pageOf([makeGame({ id: 42, libraryEntry: makeEntry({ id: 42 }) })])));
    fixture.detectChanges();
    await flushMicrotasks();
    TestBed.inject(MediaStore).clear();
    TestBed.flushEffects();
    component.ionViewWillEnter();
    await flushMicrotasks();
    expect(component.filteredItems().map(item => item.id)).toEqual([42]);
    expect(mediaLibrary.getAll).toHaveBeenCalledTimes(2);
  });

  it('loads exactly once on mode change and does not react to unrelated store writes', async () => {
    await configure(of(pageOf([])));
    fixture.detectChanges();
    await flushMicrotasks();
    mediaLibrary.getAll.mockClear();
    TestBed.inject(MediaModeService).select('animes');
    fixture.detectChanges();
    await flushMicrotasks();
    TestBed.flushEffects();
    TestBed.inject(MediaStore).setLibraryEntry(1, null, 'animes');
    TestBed.flushEffects();
    await flushMicrotasks();
    expect(mediaLibrary.getAll).toHaveBeenCalledTimes(1);
    expect(component.mediaMode.id).toBe('animes');
  });

  it('exportLibrary downloads the Excel workbook', async () => {
    await configure(of(pageOf([])));
    fixture.detectChanges();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:library-export');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    component.exportLibrary();
    await flushMicrotasks();

    expect(dataExport.downloadLibraryWorkbook).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalled();
    expect(component.successMessage).toBe('Excel export downloaded.');
    expect(component.errorMessage).toBe('');
    expect(component.exportState).toBe('idle');

    await flushMicrotasks();
    expect(revoke).toHaveBeenCalledWith('blob:library-export');
  });

  it('exportLibrary surfaces workbook export errors', async () => {
    await configure(of(pageOf([])));
    fixture.detectChanges();
    dataExport.downloadLibraryWorkbook.mockReturnValue(
      throwError(() => ({ error: 'Workbook export failed' })),
    );

    component.exportLibrary();
    await flushMicrotasks();

    expect(component.errorMessage).toBe('Workbook export failed');
    expect(component.successMessage).toBe('');
    expect(component.exportState).toBe('idle');
  });

  describe('admin create flow', () => {
    it('canCreateCatalogEntry is false for non-admins', async () => {
      await configure(of(pageOf([])));
      fixture.detectChanges();

      authIsAdmin.set(false);
      expect(component.creator.canCreate).toBe(false);
    });

    it('canCreateCatalogEntry is true for admins on creatable modes', async () => {
      await configure(of(pageOf([])));
      fixture.detectChanges();

      authIsAdmin.set(true);
      // Default media mode is games — creatable.
      expect(component.creator.canCreate).toBe(true);
    });

    it('openCreateDialog is a no-op when the user is not an admin', async () => {
      await configure(of(pageOf([])));
      fixture.detectChanges();

      authIsAdmin.set(false);
      component.creator.open();
      expect(component.creator.isOpen).toBe(false);
    });

    it('openCreateDialog resets the form and opens the modal for admins', async () => {
      await configure(of(pageOf([])));
      fixture.detectChanges();

      authIsAdmin.set(true);
      component.creator.form.name = 'leftover';
      component.creator.open();

      expect(component.creator.isOpen).toBe(true);
      expect(component.creator.form.name).toBe('');
      expect(component.creator.form.createLibraryEntry).toBe(false);
    });

    it('submitCreate flags a missing title without calling the service', async () => {
      await configure(of(pageOf([])));
      fixture.detectChanges();

      authIsAdmin.set(true);
      component.creator.open();
      component.creator.form.name = '   ';

      component.submitCreate();
      await flushMicrotasks();

      expect(component.creator.errorMessage).toBe('Title is required.');
      expect(gameService.post).not.toHaveBeenCalled();
    });

    it('submitCreate posts a game and closes the dialog on success', async () => {
      await configure(of(pageOf([])));
      fixture.detectChanges();

      authIsAdmin.set(true);
      component.creator.open();
      component.creator.form.name = 'Hades';
      component.creator.form.description = 'Escape the underworld';
      component.creator.form.platforms = 8;
      component.creator.form.playtime = 25;

      const created = Object.assign(new Game(), { id: 101, name: 'Hades' });
      gameService.post.mockReturnValue(of(created));

      component.submitCreate();
      await flushMicrotasks();

      expect(gameService.post).toHaveBeenCalledTimes(1);
      const sent = gameService.post.mock.lastCall![0];
      expect(sent.name).toBe('Hades');
      expect(sent.description).toBe('Escape the underworld');
      expect(sent.platforms).toBe(8);
      expect(sent.playtime).toBe(25);

      expect(component.creator.isOpen).toBe(false);
      expect(component.successMessage).toBe('Hades was created.');
      expect(component.creator.isSaving).toBe(false);
    });

    it('submitCreate surfaces backend errors and keeps the dialog open', async () => {
      await configure(of(pageOf([])));
      fixture.detectChanges();

      authIsAdmin.set(true);
      component.creator.open();
      component.creator.form.name = 'Hades';

      gameService.post.mockReturnValue(throwError(() => ({ error: 'Game already exists' })));

      component.submitCreate();
      await flushMicrotasks();

      expect(component.creator.errorMessage).toBe('Game already exists');
      expect(component.creator.isOpen).toBe(true);
      expect(component.creator.isSaving).toBe(false);
    });

    it('submitCreate also POSTs the library entry when the toggle is on', async () => {
      await configure(of(pageOf([])));
      fixture.detectChanges();

      authIsAdmin.set(true);
      component.creator.open();
      component.creator.form.name = 'Hades';
      component.creator.form.createLibraryEntry = true;
      component.creator.form.libraryEntry = {
        status: 2,
        timeSpend: 7,
        rating: 9,
        startDate: '2026-05-10',
        endDate: null,
        personalNotes: null,
        currentEpisode: null,
      };

      const created = Object.assign(new Game(), { id: 202, name: 'Hades' });
      gameService.post.mockReturnValue(of(created));
      mediaLibrary.addToLibrary.mockReturnValue(
        of({ id: 999, rating: 9, startDate: '2026-05-10', endDate: null, status: 2, timeSpend: 7 } as UserMediaEntry),
      );

      component.submitCreate();
      await flushMicrotasks();

      expect(mediaLibrary.addToLibrary).toHaveBeenCalledWith(202, expect.objectContaining({
        status: 2,
        timeSpend: 7,
        rating: 9,
        startDate: '2026-05-10',
      }));
    });
  });
});
