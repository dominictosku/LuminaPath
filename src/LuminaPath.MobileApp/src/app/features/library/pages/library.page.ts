import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  computed,
  DestroyRef,
  untracked,
  ElementRef,
  OnDestroy,
  OnInit,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  IonButton,
  IonContent,
  IonIcon,
  IonInfiniteScroll,
  IonInfiniteScrollContent,
  IonModal,
  IonRefresher,
  IonRefresherContent,
  IonSkeletonText,
} from '@ionic/angular/standalone';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { firstValueFrom, timer, switchMap } from 'rxjs';
import { RequestCache } from 'src/app/core/services/request-cache.service';
import { SessionScope } from 'src/app/core/auth/services/session-scope.service';
import { CollectionStats, LibraryQueryService } from 'src/app/media/services/library-query.service';
import { Platforms } from 'src/app/media/models/games.model';
import { ReleaseNotificationGame, ReleaseNotificationService } from 'src/app/shared/services/release-notification.service';
import { DataExportService } from 'src/app/shared/services/data-export.service';
import { MediaModeOption, MediaModeService } from 'src/app/shared/services/media-mode.service';
import { extractErrorMessage } from 'src/app/shared/utils/extract-error';
import { capitalize } from 'src/app/shared/utils/format';
import { triggerDownload } from 'src/app/shared/utils/download-file';
import { MediaStore } from 'src/app/media/state/media.store';
import { MediaItem } from 'src/app/media/models/media-item.model';
import { MediaLibraryForm } from 'src/app/media/models/media-library-form.model';
import { MediaLibraryViewService } from 'src/app/media/services/media-library-view.service';
import { GameStatus } from 'src/app/media/models/library-status.model';
import { LibraryCardComponent } from '../components/library-card/library-card.component';
import { LibraryTableComponent } from '../components/library-table/library-table.component';
import { LibraryListRowComponent } from '../components/library-list-row/library-list-row.component';
import { LibraryHeroComponent } from '../components/library-hero/library-hero.component';
import { LibraryToolbarComponent } from '../components/library-toolbar/library-toolbar.component';
import { LibraryAddDialogComponent } from 'src/app/media/components/library-add-dialog/library-add-dialog.component';
import { LibraryCreateDialogComponent } from 'src/app/media/components/library-create-dialog/library-create-dialog.component';
import { MyGameDetailsPage } from '../../games/pages/my-game-details.page';
import { MovieDetailsPage } from '../../movies/pages/movie-details.page';
import {
  AnimeDetailsModalComponent,
  SeriesDetailsModalComponent,
} from '../components/episodic-details-modal/episodic-details-modal.component';
import { MediaFilter } from 'src/app/core/entities/media-filter';
import { LibraryIntelligenceService } from '../services/library-intelligence.service';
import {
  LibraryFilterPreset,
  LibraryFilterState,
  OwnershipFilter,
  ReleaseDateFilter,
  SmartFilter,
  SortMode,
  ViewMode,
} from '../models/library-filter.model';
import { LibraryFilterPresetService } from '../services/library-filter-preset.service';
import { buildPageFilter } from '../domain/library-filter.helpers';
import { LIBRARY_LIST_ROW_STRIDE } from '../domain/library-virtual-list';
import { LibraryVirtualScroll } from '../services/library-virtual-scroll';
import { LibraryDetailNavigation } from '../services/library-detail-navigation';
import { LibraryBulkActions } from '../services/library-bulk-actions';
import { LibraryCatalogCreator } from '../services/library-catalog-creator';

const LIBRARY_LAYOUT_KEY = 'luminapath.library.layout';

@Component({
  selector: 'app-library',
  templateUrl: './library.page.html',
  styleUrls: ['./library.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [LibraryBulkActions, LibraryCatalogCreator, LibraryDetailNavigation],
  imports: [
    RouterLink,
    IonButton,
    IonContent,
    IonIcon,
    IonInfiniteScroll,
    IonInfiniteScrollContent,
    IonModal,
    IonRefresher,
    IonRefresherContent,
    IonSkeletonText,
    LibraryCardComponent,
    LibraryListRowComponent,
    LibraryTableComponent,
    LibraryHeroComponent,
    LibraryToolbarComponent,
    LibraryAddDialogComponent,
    LibraryCreateDialogComponent,
    MyGameDetailsPage,
    MovieDetailsPage,
    AnimeDetailsModalComponent,
    SeriesDetailsModalComponent,
  ],
})
export class LibraryPage implements OnInit, AfterViewInit, OnDestroy {
  private readonly mediaStore = inject(MediaStore);
  readonly refreshing = this.mediaStore.isRefreshing;
  readonly showingPrevious = this.mediaStore.showingPrevious;
  private readonly libraryQueries = inject(LibraryQueryService);
  private readonly cache = inject(RequestCache);
  private readonly session = inject(SessionScope);
  private readonly refreshStats = signal(0);
  readonly collection = signal<CollectionStats | null>(null);
  private releaseNotifications = inject(ReleaseNotificationService);
  private dataExport = inject(DataExportService);
  private router = inject(Router);
  readonly details = inject(LibraryDetailNavigation);
  readonly isDiscover = this.details.isDiscover;
  private readonly viewActive = signal(true);
  private readonly destroyRef = inject(DestroyRef);
  private readonly cdr = inject(ChangeDetectorRef);
  private loadRevision = 0;
  private mediaModeService = inject(MediaModeService);
  readonly mediaOptions = this.mediaModeService.options;
  readonly mediaView = inject(MediaLibraryViewService);
  private libraryIntelligence = inject(LibraryIntelligenceService);
  private libraryFilterPresets = inject(LibraryFilterPresetService);
  readonly bulk = inject(LibraryBulkActions);
  readonly creator = inject(LibraryCatalogCreator);

  items: MediaItem[] = [];
  /**
   * Signal-backed so the virtualisation window (which reads the list length
   * to compute total height + slice bounds) reacts whenever the data set
   * changes — refresh, infinite-scroll page, mediaStore upsert from a
   * detail page, etc. Kept narrow on purpose; templates read via `()`.
   */
  filteredItems = signal<MediaItem[]>([]);
  searchTerm = '';
  ownershipFilter: OwnershipFilter = this.isDiscover ? 'all' : 'mine';
  priorities: number[] = [];
  statusFilter = 'all';
  platformFilter = 'all';
  releaseDateFilter: ReleaseDateFilter = 'all';
  releaseDateFrom = '';
  releaseDateTo = '';
  sortMode: SortMode = 'title';
  smartFilter: SmartFilter = 'none';
  presetName = '';
  savedPresets: LibraryFilterPreset[] = [];
  // Only summarize loaded rows for the offline fallback or a finish pick.
  readonly loadedSummary = computed(() =>
    this.libraryIntelligence.summarize(this.filteredItems(), this.mediaModeService.mode()));
  private readonly layout = signal<ViewMode>(this.initialLayout());
  get viewMode(): ViewMode { return this.layout(); }
  set viewMode(value: ViewMode) {
    this.layout.set(value);
    if (!this.isDiscover) {
      try { localStorage.setItem(LIBRARY_LAYOUT_KEY, value); } catch { /* Storage may be disabled. */ }
    }
  }

  private initialLayout(): ViewMode {
    if (this.isDiscover) return 'grid';
    try {
      const saved = localStorage.getItem(LIBRARY_LAYOUT_KEY);
      if (saved === 'list' || saved === 'table') return saved;
    } catch { /* Use the default layout. */ }
    return 'grid';
  }

  isLoading = true;
  isLoadingMore = false;
  exportState: 'idle' | 'working' = 'idle';
  errorMessage = '';
  successMessage = '';
  savingItemIds = new Set<number>();
  selectedItem: MediaItem | null = null;
  isAddDialogOpen = false;
  entryForm: MediaLibraryForm = {
    status: GameStatus.Planned,
    timeSpend: 0,
    rating: null,
    startDate: '',
    endDate: '',
    currentEpisode: null,
  };
  mediaMode: MediaModeOption;
  currentPage = 1;
  totalPages = 1;

  private readonly pageSize = 24;

  // All layouts use the existing Ionic scroll container.
  protected readonly listRowStride = LIBRARY_LIST_ROW_STRIDE;
  protected readonly scroll = new LibraryVirtualScroll(this.filteredItems, this.layout);

  private scrollElement?: HTMLElement;
  private warmedPage = 0;
  private readonly toolbarRef = viewChild(LibraryToolbarComponent, { read: ElementRef });
  private readonly toolbar = viewChild(LibraryToolbarComponent);
  private readonly contentRef = viewChild<IonContent>(IonContent);
  private readonly listAnchorRef = viewChild<ElementRef<HTMLElement>>('listAnchor');

  private readonly handleResize = () => {
    this.scroll.syncViewportHeight();
    void this.measureListAnchor();
    this.cdr.markForCheck();
  };

  readonly platforms = Platforms;
  readonly sortOptions: { label: string; value: SortMode }[] = [
    { label: 'Title A-Z', value: 'title' },
    { label: 'Newest release', value: 'release-desc' },
    { label: 'Oldest release', value: 'release-asc' },
    { label: 'Priority: highest first', value: 'priority-asc' },
    { label: 'Priority: lowest first', value: 'priority-desc' },
    { label: 'Highest rating', value: 'rating-desc' },
    { label: 'Most tracked hours', value: 'tracked-desc' },
    { label: 'Least remaining', value: 'remaining-asc' },
    { label: 'Recently added', value: 'recently-added' },
    { label: 'Best to finish', value: 'best-finish' },
  ];

  get visibleSortOptions() {
    return this.isDiscover
      ? this.sortOptions.filter((option) => ['title', 'release-desc', 'release-asc'].includes(option.value))
      : this.sortOptions;
  }

  constructor() {
    this.mediaMode = this.mediaModeService.mode();
    // Reconcile changes that affect search results, page boundaries or sorting.
    // Only the visible tab may issue the request, and only once per bulk edit.
    effect(() => {
      if (!this.viewActive() || !this.mediaStore.needsRefresh() || this.bulk.isBulkMutating) return;
      untracked(() => this.loadMedia());
    });
    effect(() => {
      const mode = this.mediaModeService.mode();
      untracked(() => {
        if (mode.id === this.mediaMode.id) return;
        this.mediaMode = mode;
        this.bulk.resetForMode();
        this.clearFilters(false);
        this.loadSavedPresets();
        if (this.viewActive()) this.loadMedia();
        this.cdr.markForCheck();
      });
    });
    // Load collection totals independently of search, sorting and paging.
    // Collapse bursts of bulk edits into a single refresh. The request cache
    // is scoped to the signed-in user and server, including offline snapshots.
    effect((onCleanup) => {
      const kind = this.mediaModeService.mode().id;
      const revision = this.mediaStore.collectionRevision();
      this.refreshStats();
      if (!this.viewActive() || !this.session.owner()) {
        this.collection.set(null);
        return;
      }
      const key = 'library:collection:' + kind;
      const cached = this.cache.get<CollectionStats>(key);
      this.collection.set(cached ?? null);
      if (this.session.offline() || (cached && this.cache.isFresh(key))) return;
      const subscription = timer(revision ? 200 : 0).pipe(
        switchMap(() => this.libraryQueries.collection(kind)),
      ).subscribe({
        next: stats => {
          this.cache.set(key, stats);
          this.collection.set(stats);
        },
        error: () => { /* Keep cached totals or label the loaded subset. */ },
      });
      onCleanup(() => subscription.unsubscribe());
    });

    // Mirror store state into local fields. Fires on initial load AND when
    // any consumer (e.g., a detail page) upserts/patches a cached item, so
    // the library view stays consistent with mutations that happen elsewhere.
    effect(() => {
      const items = this.mediaStore.items();
      if (!this.viewActive()) return;
      this.items = items;
      this.currentPage = this.mediaStore.page();
      this.totalPages = this.mediaStore.totalPages();
      const storeError = this.mediaStore.error();
      if (storeError) {
        this.errorMessage = storeError;
      }
      this.applyLoadedMedia();
      this.cdr.markForCheck();
    });

    // Re-measure the list anchor whenever it (re)appears or the data set
    // size changes (the data above the list — finish-pick, results-heading
    // — can shift its Y between empty/non-empty states).
    effect((onCleanup) => {
      const anchor = this.listAnchorRef()?.nativeElement;
      const toolbar = this.toolbarRef()?.nativeElement;
      if (!anchor || !this.viewActive()) return;
      this.filteredItems();
      void this.bulk.selectionMode;
      const measure = () => void this.measureListAnchor();
      queueMicrotask(measure);
      if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(measure);
        observer.observe(anchor);
        if (toolbar) observer.observe(toolbar);
        onCleanup(() => observer.disconnect());
      }
    });
  }

  ngOnInit() {
    this.bulk.configure({
      filteredItems: this.filteredItems,
      onSuccess: (message) => {
        this.successMessage = message;
        this.cdr.markForCheck();
      },
      onError: (message) => {
        this.errorMessage = message;
        this.cdr.markForCheck();
      },
    });
    this.details.connect({
      open: item => {
        this.openEntryDialog(item);
        this.cdr.markForCheck();
      },
      close: () => {
        this.isAddDialogOpen = false;
        this.selectedItem = null;
        this.cdr.markForCheck();
      },
      error: message => {
        this.errorMessage = message;
        this.cdr.markForCheck();
      },
    });
    // Resolve a deep link's media kind before the first list request.
    this.mediaMode = this.mediaModeService.mode();
    this.loadSavedPresets();
    this.loadMedia();
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.handleResize, { passive: true });
    }
  }

  ngAfterViewInit(): void {
    // Initial offset measurement once the list anchor is laid out. The
    // effect set up in the constructor will catch later changes (view-mode
    // flip, data load that grows content above).
    void this.measureListAnchor();
  }

  ngOnDestroy(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.handleResize);
    }
  }

  /**
   * IonContent fires `(ionScroll)` at roughly frame-rate; signal writes are
   * cheap and the visible-window computed re-derives lazily, so we just
   * forward the scrollTop and let the virtual-scroll controller do the rest.
   */
  protected onContentScroll(event: CustomEvent): void {
    const top = event.detail?.scrollTop;
    this.scroll.onScroll(top);
    const el = this.scrollElement;
    if (!el || !this.viewActive() || !this.hasMorePages || this.isLoading || this.isLoadingMore
        || this.refreshing() || this.showingPrevious() || this.warmedPage === this.currentPage) return;
    // Warm just one page when the reader gets within a viewport of the end.
    const remaining = el.scrollHeight - el.clientHeight - top;
    if (top > 0 && remaining <= Math.max(480, el.clientHeight)) {
      this.warmedPage = this.currentPage;
      this.mediaStore.prefetchNextPage(this.createPageFilter(this.currentPage + 1));
    }
  }

  /**
   * Convert the list anchor's viewport position into scroll-container
   * coordinates so the visible-window math can subtract it from scrollTop
   * and get the offset *inside* the list.
   */
  private async measureListAnchor(): Promise<void> {
    const anchor = this.listAnchorRef()?.nativeElement;
    const content = this.contentRef();
    if (!anchor || !content) return;
    try {
      const scrollEl = await content.getScrollElement();
      if (!scrollEl || this.listAnchorRef()?.nativeElement !== anchor) return;
      this.scrollElement = scrollEl;
      if (this.viewMode === 'grid') this.scroll.measureGrid(anchor);
      const anchorRect = anchor.getBoundingClientRect();
      const scrollRect = scrollEl.getBoundingClientRect();
      this.scroll.onScroll(scrollEl.scrollTop);
      this.scroll.setOffsetTop(anchorRect.top - scrollRect.top + scrollEl.scrollTop);
    } catch {
      // getScrollElement can reject pre-hydration in tests — non-fatal,
      // the computed falls back to its initial-render slab.
    }
  }

  ionViewWillLeave(): void {
    this.viewActive.set(false);
  }

  ionViewWillEnter(): void {
    this.viewActive.set(true);
    this.items = this.mediaStore.items();
    this.applyLoadedMedia();
    // Ionic retains tab pages. Recover only if another view changed the store;
    // returning to a matching list preserves its filters, pages and scroll.
    if (!this.mediaStore.matchesCatalog(this.createPageFilter(1))) {
      this.loadMedia();
    }
    this.cdr.markForCheck();
  }

  loadMedia(event?: CustomEvent) {
    const revision = ++this.loadRevision;
    this.warmedPage = 0;
    if (event) this.invalidateCollection();
    this.isLoadingMore = false;
    this.errorMessage = '';
    const request = this.mediaStore.loadCatalog(this.createPageFilter(1));
    this.isLoading = this.mediaStore.isLoading() && !event;

    void request.then(() => {
      this.completeRefresh(event);
      if (revision !== this.loadRevision || this.destroyRef.destroyed) return;
      this.isLoading = false;
      if (this.mediaMode.id === 'games') {
        this.releaseNotifications.syncForGames(this.gamesForReleaseNotifications());
      }
      this.cdr.markForCheck();
    });
  }

  loadMoreMedia(event?: CustomEvent) {
    if (this.isLoading || this.isLoadingMore || this.refreshing() || this.showingPrevious() || !this.hasMorePages) {
      this.completeInfiniteScroll(event);
      return;
    }

    this.isLoadingMore = true;
    this.errorMessage = '';

    const revision = this.loadRevision;
    void this.mediaStore.loadNextPage(this.createPageFilter(this.currentPage + 1)).then(() => {
      this.completeInfiniteScroll(event);
      if (revision !== this.loadRevision || this.destroyRef.destroyed) return;
      this.isLoadingMore = false;
      if (this.mediaMode.id === 'games') {
        this.releaseNotifications.syncForGames(this.gamesForReleaseNotifications());
      }
      this.cdr.markForCheck();
    });
  }

  applyFilters() {
    this.loadMedia();
  }

  private applyLoadedMedia(): void {
    this.filteredItems.set(this.ownershipFilter === 'mine'
      ? this.items.filter((item) => item.libraryEntry != null) : this.items);
    // Prune on data changes only. Reading selection in the store effect would
    // re-run it every time pruning replaces the selected ID set.
    untracked(() => this.bulk.prune());
  }

  clearFilters(apply = true) {
    this.toolbar()?.cancelPendingSearch();
    this.searchTerm = '';
    this.ownershipFilter = this.isDiscover ? 'all' : 'mine';
    this.priorities = [];
    this.statusFilter = 'all';
    this.platformFilter = 'all';
    this.releaseDateFilter = 'all';
    this.releaseDateFrom = '';
    this.releaseDateTo = '';
    this.sortMode = 'title';
    this.smartFilter = 'none';
    this.presetName = '';
    if (apply) {
      this.loadMedia();
    }
  }

  onReleaseDateFilterChange(): void {
    if (this.releaseDateFilter !== 'custom') {
      this.releaseDateFrom = '';
      this.releaseDateTo = '';
    }
    this.loadMedia();
  }

  setSmartFilter(filter: SmartFilter): void {
    this.smartFilter = filter;
    if (filter === 'best') {
      this.ownershipFilter = 'mine';
      this.statusFilter = 'all';
      this.platformFilter = 'all';
      this.searchTerm = '';
      this.sortMode = 'best-finish';
    }
    this.loadMedia();
  }

  saveCurrentPreset(): void {
    this.savedPresets = this.libraryFilterPresets.upsert(
      this.mediaMode, this.savedPresets, this.presetName, this.filterState(),
    );
    this.presetName = '';
  }

  applyPreset(preset: LibraryFilterPreset): void {
    this.toolbar()?.cancelPendingSearch();
    this.searchTerm = preset.searchTerm ?? '';
    this.ownershipFilter = this.isDiscover ? 'all' : 'mine';
    this.priorities = !this.isDiscover && Array.isArray(preset.priorities)
      ? preset.priorities.filter(p => Number.isInteger(p) && p >= 0 && p <= 4) : [];
    this.statusFilter = this.isDiscover ? 'all' : preset.statusFilter ?? 'all';
    this.platformFilter = preset.platformFilter ?? 'all';
    this.releaseDateFilter = preset.releaseDateFilter ?? 'all';
    this.releaseDateFrom = preset.releaseDateFrom ?? '';
    this.releaseDateTo = preset.releaseDateTo ?? '';
    this.sortMode = this.visibleSortOptions.some((option) => option.value === preset.sortMode) ? preset.sortMode : 'title';
    this.smartFilter = this.isDiscover ? 'none' : preset.smartFilter ?? 'none';
    this.loadMedia();
  }

  deletePreset(preset: LibraryFilterPreset, event?: Event): void {
    event?.stopPropagation();
    this.savedPresets = this.savedPresets.filter((item) => item.id !== preset.id);
    this.libraryFilterPresets.save(this.mediaMode.id, this.savedPresets);
  }

  onCustomReleaseDateChange(): void {
    if (this.releaseDateFilter !== 'custom') {
      return;
    }
    this.loadMedia();
  }

  openEntryDialog(item: MediaItem) {
    if (this.savingItemIds.has(item.id)) {
      return;
    }

    this.errorMessage = '';
    this.successMessage = '';
    this.selectedItem = item;
    this.entryForm = this.createEntryForm(item);
    this.isAddDialogOpen = true;
  }

  closeAddDialog() {
    if (this.selectedItem && this.isAdding(this.selectedItem)) {
      return;
    }

    this.isAddDialogOpen = false;
    this.selectedItem = null;
    this.details.clearEditor();
  }

  async saveEntry(): Promise<void> {
    const item = this.selectedItem;

    if (!item || this.savingItemIds.has(item.id)) {
      return;
    }

    this.errorMessage = '';
    this.successMessage = '';
    this.savingItemIds.add(item.id);

    const details = this.mediaView.toLibraryEntryDetails(this.entryForm, this.mediaMode);
    const existingEntry = this.libraryEntry(item);

    try {
      if (existingEntry) {
        await this.mediaStore.updateLibraryEntry(existingEntry.id, item.id, details);
        this.successMessage = `${item.name} was saved.`;
      } else {
        await this.mediaStore.addToLibrary(item.id, details);
        this.successMessage = `${item.name} was added to your ${this.mediaMode.singular} list.`;
      }
      this.isAddDialogOpen = false;
      this.selectedItem = null;
      this.details.clearEditor();
      this.triggerAddHaptic();
      if (this.mediaMode.id === 'games') {
        this.releaseNotifications.syncForGames(this.gamesForReleaseNotifications());
      }
    } catch (error) {
      this.errorMessage = this.entryErrorMessage(error);
    } finally {
      this.savingItemIds.delete(item.id);
      this.cdr.markForCheck();
    }
  }

  isAdding(item: MediaItem): boolean {
    return this.savingItemIds.has(item.id);
  }

  browseMedia(): void {
    void this.router.navigate(['/discover']);
  }

  get hasActiveFilters(): boolean {
    return this.priorities.length > 0 || !!this.searchTerm.trim() || this.statusFilter !== 'all' || this.platformFilter !== 'all'
      || this.releaseDateFilter !== 'all' || this.smartFilter !== 'none';
  }

  selectMediaMode(id: string): void {
    const mode = this.mediaOptions.find((option) => option.id === id);
    if (mode) this.mediaModeService.select(mode.id);
  }

  openDetails(item: MediaItem): void {
    if (this.isAdding(item)) return;
    this.successMessage = '';
    this.isAddDialogOpen = false;
    this.selectedItem = null;
    this.details.open(item);
  }

  isEditingEntry(): boolean {
    return !!(this.selectedItem && this.libraryEntry(this.selectedItem));
  }

  /** Create the catalog entry via the page-scoped creator, then surface
   *  feedback and refresh the list. */
  submitCreate(): void {
    void this.creator.submit((name) => {
      this.successMessage = `${name} was created.`;
      this.invalidateCollection();
      this.triggerAddHaptic();
      this.loadMedia();
      this.cdr.markForCheck();
    }).finally(() => this.cdr.markForCheck());
  }

  async exportLibrary(): Promise<void> {
    if (this.exportState === 'working') {
      return;
    }

    this.exportState = 'working';
    this.errorMessage = '';
    this.successMessage = '';

    try {
      const download = await firstValueFrom(this.dataExport.downloadLibraryWorkbook());
      triggerDownload(download.blob, download.fileName);
      this.successMessage = 'Excel export downloaded.';
    } catch (error) {
      this.errorMessage = extractErrorMessage(error, 'Excel export could not be downloaded.');
    } finally {
      this.exportState = 'idle';
      this.cdr.markForCheck();
    }
  }

  get hasMorePages(): boolean {
    return this.currentPage < this.totalPages;
  }

  get isGamesMode(): boolean {
    return this.mediaView.isGamesMode(this.mediaMode);
  }

  get isEpisodeMode(): boolean {
    return this.mediaView.isEpisodeMode(this.mediaMode);
  }

  get statusOptions() {
    return this.mediaView.statusOptions(this.mediaMode);
  }

  get resultCount(): number | null {
    // Older offline snapshots lack a total. Only infer it for a complete list.
    return this.mediaStore.totalCount() ?? (this.hasMorePages || !this.currentPage ? null : this.filteredItems().length);
  }

  get resultTitle(): string {
    const count = this.resultCount;
    return count === null ? this.mediaMode.label : this.mediaView.resultTitle(count, this.mediaMode);
  }

  get emptyTitle(): string {
    return this.mediaView.emptyTitle(this.mediaMode);
  }

  private invalidateCollection(): void {
    this.cache.invalidate('library:collection:' + this.mediaMode.id);
    this.refreshStats.update(value => value + 1);
  }

  // Only the three labels used by the inline "finish-pick" section remain
  // on the page. Display helpers consumed by sub-components are reached
  // through MediaLibraryViewService injected inside those components.
  statusLabel(item: MediaItem): string {
    return this.mediaView.statusLabel(item, this.mediaMode);
  }

  progressOf(item: MediaItem): number {
    return this.mediaView.progressOf(item, this.mediaMode);
  }

  remainingLabel(item: MediaItem): string {
    return this.mediaView.remainingLabel(item, this.mediaMode);
  }

  private completeRefresh(event?: CustomEvent) {
    const target = event?.target as HTMLIonRefresherElement | undefined;
    target?.complete();
  }

  private completeInfiniteScroll(event?: CustomEvent) {
    const target = event?.target as HTMLIonInfiniteScrollElement | undefined;
    target?.complete();
  }

  private filterState(): LibraryFilterState {
    return {
      searchTerm: this.searchTerm,
      ownershipFilter: this.ownershipFilter,
      priorities: this.priorities,
      statusFilter: this.statusFilter,
      platformFilter: this.platformFilter,
      releaseDateFilter: this.releaseDateFilter,
      releaseDateFrom: this.releaseDateFrom,
      releaseDateTo: this.releaseDateTo,
      sortMode: this.sortMode,
      smartFilter: this.smartFilter,
    };
  }

  private createPageFilter(pageIndex: number): MediaFilter {
    return buildPageFilter(this.filterState(), {
      pageIndex,
      pageSize: this.pageSize,
      isGamesMode: this.isGamesMode,
    });
  }

  private triggerAddHaptic(): void {
    Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {
    });
  }

  private createEntryForm(item?: MediaItem): MediaLibraryForm {
    return this.mediaView.createLibraryForm(item ?? null, this.mediaMode);
  }

  private libraryEntry(item: MediaItem) {
    return this.mediaView.libraryEntry(item);
  }

  private loadSavedPresets(): void {
    this.savedPresets = this.libraryFilterPresets.load(this.mediaMode.id);
  }

  private entryErrorMessage(error: unknown): string {
    return extractErrorMessage(error, `${capitalize(this.mediaMode.singular)} could not be added to your list.`);
  }

  private gamesForReleaseNotifications(): ReleaseNotificationGame[] {
    return this.items.map((game) => ({
      id: game.id,
      name: game.name,
      releaseDate: game.releaseDate,
      myGames: game.libraryEntry,
    }));
  }
}
