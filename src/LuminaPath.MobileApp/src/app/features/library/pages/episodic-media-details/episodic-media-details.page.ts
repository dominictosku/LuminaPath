import { HttpErrorResponse } from '@angular/common/http';
import { DetailCoverComponent } from 'src/app/shared/components/media/detail-cover/detail-cover.component';
import { Location } from '@angular/common';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  EventEmitter,
  Input,
  OnChanges,
  OnInit,
  Output,
  SimpleChanges,
  inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  IonBadge,
  IonButton,
  IonContent,
  IonHeader,
  IonIcon,
  IonProgressBar,
  IonSpinner,
} from '@ionic/angular/standalone';
import { firstValueFrom } from 'rxjs';
import { AuthService } from 'src/app/core/auth/services/auth.service';
import { mediaImageUrl } from 'src/app/shared/utils/media-url';
import { formatHoursMinutes, formatShortDate } from 'src/app/shared/utils/format';
import { serializeDate, toDateInputValue } from 'src/app/shared/utils/date-helpers';
import { goBackOrHome } from 'src/app/shared/utils/navigation';
import { extractErrorMessage } from 'src/app/shared/utils/extract-error';
import { MEDIA_MODE_OPTIONS, MediaModeOption } from 'src/app/shared/services/media-mode.service';
import { RequestCache } from 'src/app/core/services/request-cache.service';
import { DetailTabOption, DetailTabsComponent } from 'src/app/shared/components/detail-tabs/detail-tabs.component';
import { MediaAvailabilityComponent } from 'src/app/shared/components/media-availability/media-availability.component';
import { MediaVideosComponent } from 'src/app/shared/components/media-videos/media-videos.component';
import { CompletionCardService } from 'src/app/shared/services/completion-card.service';
import { LibraryEntryDetails } from 'src/app/media/models/media-item.model';
import { watchStatusLabel } from 'src/app/media/models/library-status.model';
import { MediaLibraryViewService } from 'src/app/media/services/media-library-view.service';
import { MediaStore } from 'src/app/media/state/media.store';
import { MediaDetailToolbarComponent } from 'src/app/media/components/media-detail-toolbar/media-detail-toolbar.component';
import { MediaDetailController } from 'src/app/media/services/media-detail.controller';
import { LibraryCreateDialogComponent } from 'src/app/media/components/library-create-dialog/library-create-dialog.component';
import {
  CreateMediaForm,
  emptyCreateForm,
} from 'src/app/media/components/library-create-dialog/library-create-dialog.model';
import { EPISODIC_MEDIA_ADAPTER, EPISODIC_MEDIA_CONFIG } from 'src/app/media/adapters/episodic-media.tokens';
import {
  CatalogPatch,
  EpisodicLibraryEntry,
  EpisodicMediaSummary,
  EpisodicMediaView,
} from 'src/app/media/adapters/episodic-media.types';

@Component({
  selector: 'app-episodic-media-details',
  templateUrl: './episodic-media-details.page.html',
  styleUrls: ['./episodic-media-details.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DetailCoverComponent,
    RouterLink,
    IonBadge,
    IonButton,
    IonContent,
    IonHeader,
    MediaDetailToolbarComponent,
    IonIcon,
    IonProgressBar,
    IonSpinner,
    DetailTabsComponent,
    LibraryCreateDialogComponent,
    MediaAvailabilityComponent,
    MediaVideosComponent,
],
})
export class EpisodicMediaDetailsPage implements OnInit, OnChanges {
  @Input() mediaId?: number | string | null;
  @Input() isModal = false;
  @Output() dismiss = new EventEmitter<void>();

  readonly config = inject(EPISODIC_MEDIA_CONFIG);
  private readonly adapter = inject(EPISODIC_MEDIA_ADAPTER);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly mediaStore = inject(MediaStore);
  private readonly mediaView = inject(MediaLibraryViewService);
  private readonly cache = inject(RequestCache);
  private readonly completionCard = inject(CompletionCardService);
  private readonly cdr = inject(ChangeDetectorRef);
  readonly auth = inject(AuthService);

  /** Resolved at construction time from the kind on the supplied config. */
  readonly mediaMode: MediaModeOption =
    MEDIA_MODE_OPTIONS.find((option) => option.id === inject(EPISODIC_MEDIA_CONFIG).kind)
      ?? MEDIA_MODE_OPTIONS[0];
  readonly detailTabs: readonly DetailTabOption[] = [
    { value: 'overview', label: 'Overview' },
    { value: 'gallery', label: 'Gallery' },
  ];

  media: EpisodicMediaView | null = null;
  private detailLoadRevision = 0;
  isLoading = true;
  errorMessage = '';
  headerCondensed = false;
  selectedTab: 'overview' | 'gallery' = 'overview';
  completionCardMessage = '';

  readonly actions = new MediaDetailController<EpisodicMediaView>({
    mode: this.mediaMode,
    entity: () => this.media,
    libraryEntryId: () => this.libraryEntryId,
    removeEntry: id => this.adapter.delete(id),
    removeMessage: this.config.removeMessage + ' The title stays in the catalog.',
    canEdit: () => this.canEditCatalog,
    toForm: media => this.mediaToCreateForm(media),
    saveEdit: (media, name, form) => this.adapter.updateCatalog(media.id, this.buildCatalogPatch(media, name, form), media),
    deleteEntity: media => this.adapter.deleteCatalog(media.id),
    parentId: media => media.parentId,
    childIds: media => media.seasons.map(season => season.id),
    deleteWarning: media => media.seasons.length ? 'All linked seasons and their library entries will also be deleted.' : '',
    reload: media => this.loadMedia(media.id, true),
    close: () => {
      ++this.detailLoadRevision;
      this.goBack();
    },
  });

  private readonly destroyRef = inject(DestroyRef);

  ngOnInit(): void {
    if (this.isModal && this.mediaId != null) {
      const id = Number(this.mediaId);
      if (Number.isInteger(id) && id > 0) {
        this.isLoading = true;
        this.errorMessage = '';
        this.selectedTab = 'overview';
        void this.loadMedia(id);
      }
      return;
    }

    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(async (params) => {
      const paramId = params.get(this.config.paramKey);
      const mediaId = Number(this.mediaId ?? paramId);
      if (!Number.isInteger(mediaId) || mediaId <= 0) {
        this.showError(this.config.notFoundLabel);
        return;
      }

      this.isLoading = true;
      this.errorMessage = '';
      this.selectedTab = 'overview';
      this.cdr.markForCheck();
      await this.loadMedia(mediaId);
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['mediaId'] && !changes['mediaId'].firstChange && this.mediaId != null) {
      const id = Number(this.mediaId);
      if (Number.isInteger(id) && id > 0) {
        this.isLoading = true;
        this.errorMessage = '';
        this.selectedTab = 'overview';
        void this.loadMedia(id);
      }
    }
  }

  get libraryEntry(): EpisodicLibraryEntry | null {
    return this.media?.libraryEntry ?? null;
  }

  get libraryEntryId(): number | null {
    const id = Number(this.libraryEntry?.id);
    return Number.isInteger(id) && id > 0 ? id : null;
  }

  get isInLibrary(): boolean {
    return this.libraryEntryId !== null;
  }

  get libraryStatusLabel(): string {
    return this.isInLibrary ? 'Already in your library' : 'Not in library';
  }

  get statusLabel(): string {
    const status = this.libraryEntry?.status;
    return status == null ? 'Catalog' : watchStatusLabel(Number(status));
  }

  get releaseLabel(): string {
    return formatShortDate(this.media?.releaseDate);
  }

  get fourthMetaLabel(): string {
    const value = this.media?.[this.config.fourthMetaSource] ?? null;
    const formatted = formatHoursMinutes(value);
    if (this.config.perEpisodeSuffix && value != null && Number(value) > 0) {
      return `${formatted} ${this.config.perEpisodeSuffix}`;
    }
    return formatted;
  }

  get genreLabel(): string {
    const genre = (this.media?.genre ?? '').trim();
    return genre.length ? genre : 'Unspecified';
  }

  get currentEpisode(): number {
    return Math.max(0, Number(this.libraryEntry?.currentEpisode) || 0);
  }

  get totalEpisodes(): number {
    return Math.max(0, Number(this.media?.episodeCount) || 0);
  }

  get episodeLabel(): string {
    if (this.totalEpisodes <= 0) {
      return this.currentEpisode > 0 ? `Episode ${this.currentEpisode}` : 'No episode count';
    }
    return this.isInLibrary
      ? `Episode ${this.currentEpisode}/${this.totalEpisodes}`
      : `${this.totalEpisodes} episodes`;
  }

  get progress(): number {
    const total = this.totalEpisodes;
    return total > 0 ? Math.min(100, Math.round((this.currentEpisode / total) * 100)) : 0;
  }

  get seasons(): EpisodicMediaSummary[] {
    return this.media?.seasons ?? [];
  }

  get hasParent(): boolean {
    return !!this.media?.parentId;
  }

  get primaryActionLabel(): string {
    const status = Number(this.libraryEntry?.status ?? 1);
    if (status === 3) return this.config.replayLabel;
    if (this.totalEpisodes > 0 && this.currentEpisode >= this.totalEpisodes) {
      return 'Mark completed';
    }
    if (this.totalEpisodes > 0) {
      return `Watch ep. ${this.currentEpisode + 1}/${this.totalEpisodes}`;
    }
    return `Watch episode ${this.currentEpisode + 1}`;
  }

  get primaryActionIcon(): string {
    const status = Number(this.libraryEntry?.status ?? 1);
    if (status === 3) return 'refresh-outline';
    if (this.totalEpisodes > 0 && this.currentEpisode >= this.totalEpisodes) {
      return 'checkmark-done-outline';
    }
    return 'play-forward-outline';
  }

  get canShareCompletionCard(): boolean {
    return this.isInLibrary && Number(this.libraryEntry?.status ?? -1) === 3;
  }

  get canMarkComplete(): boolean {
    const status = Number(this.libraryEntry?.status ?? 1);
    if (status === 3) return false;
    if (this.totalEpisodes > 0 && this.currentEpisode >= this.totalEpisodes) return false;
    return true;
  }

  imageUrl(): string {
    return mediaImageUrl(this.media?.image);
  }

  seasonImageUrl(season: EpisodicMediaSummary): string {
    return mediaImageUrl(season.image ?? null);
  }

  seasonReleaseLabel(season: EpisodicMediaSummary): string {
    return formatShortDate(season.releaseDate);
  }

  onScroll(event: CustomEvent<{ scrollTop: number }>): void {
    const scrollTop = event.detail?.scrollTop ?? 0;
    const condensed = scrollTop > 140;
    if (condensed !== this.headerCondensed) {
      this.headerCondensed = condensed;
    }
  }

  async addToLibrary(): Promise<void> {
    const id = this.media?.id;
    if (!id || this.isInLibrary) return;
    await this.actions.updateLibrary(
      () => this.adapter.add(id, { status: 1, timeSpend: null, currentEpisode: 0 }),
      'Could not add this title to your library. Please try again.',
    );
  }

  setDetailTab(value: unknown): void {
    this.selectedTab = value === 'gallery' ? 'gallery' : 'overview';
  }

  async exportCompletionCard(): Promise<void> {
    if (!this.media || !this.canShareCompletionCard) {
      return;
    }

    this.completionCardMessage = '';
    try {
      const fileName = await this.completionCard.export({
        title: this.media.name,
        kindLabel: this.mediaMode.singular,
        statusLabel: this.statusLabel,
        coverUrl: this.imageUrl(),
        rating: this.libraryEntry?.rating ?? null,
        completedAt: this.libraryEntry?.endDate ?? null,
        detailLines: [
          this.episodeLabel,
          this.genreLabel,
          this.fourthMetaLabel,
        ],
      });
      this.completionCardMessage = `Saved ${fileName}.`;
    } catch (error) {
      this.completionCardMessage = extractErrorMessage(error, 'Completion card could not be exported.');
    } finally {
      this.cdr.markForCheck();
    }
  }

  async runPrimaryAction(): Promise<void> {
    const status = Number(this.libraryEntry?.status ?? 1);
    if (status === 3) {
      await this.updateLibrary({ currentEpisode: 0, status: 2, endDate: null });
      return;
    }
    if (this.totalEpisodes > 0 && this.currentEpisode >= this.totalEpisodes) {
      await this.markComplete();
      return;
    }
    await this.watchNextEpisode();
  }

  async watchNextEpisode(): Promise<void> {
    if (this.actions.busy) return;
    const next = this.currentEpisode + 1;
    const total = this.totalEpisodes;
    const reachedEnd = total > 0 && next >= total;
    const status = reachedEnd ? 3 : 2;
    await this.updateLibrary({
      currentEpisode: next,
      status,
      endDate: reachedEnd && !this.libraryEntry?.endDate ? new Date().toISOString() : undefined,
    });
  }

  async markComplete(): Promise<void> {
    if (this.actions.busy) return;
    const total = this.totalEpisodes;
    await this.updateLibrary({
      currentEpisode: total > 0 ? total : this.currentEpisode,
      status: 3,
      endDate: this.libraryEntry?.endDate ? undefined : new Date().toISOString(),
    });
  }

  goBack(): void {
    if (this.isModal) {
      this.dismiss.emit();
      return;
    }
    goBackOrHome(this.location, this.router);
  }

  private async updateLibrary(patch: Partial<LibraryEntryDetails>): Promise<void> {
    const mediaId = this.media?.id;
    const libraryEntryId = this.libraryEntryId;
    const entry = this.libraryEntry;
    if (!mediaId || libraryEntryId == null || entry == null || this.actions.busy) return;

    await this.actions.updateLibrary(
      () => this.adapter.update(libraryEntryId, mediaId, {
        status: patch.status ?? Number(entry.status ?? 1),
        timeSpend: patch.timeSpend ?? (entry.currentWatchTimeMinutes != null ? entry.currentWatchTimeMinutes / 60 : entry.timeSpend),
        rating: patch.rating ?? entry.rating ?? null,
        startDate: patch.startDate ?? serializeDate(entry.startDate),
        endDate: patch.endDate === undefined ? serializeDate(entry.endDate) : patch.endDate,
        currentEpisode: patch.currentEpisode ?? Number(entry.currentEpisode ?? 0),
      }),
      'Could not save your watch progress. Please try again.',
    );
  }

  private async loadMedia(mediaId: number, afterEdit = false): Promise<void> {
    if (this.media?.id !== mediaId) {
      this.actions.error.set('');
      this.completionCardMessage = '';
    }
    const revision = ++this.detailLoadRevision;
    const cacheKey = `media:${this.config.kind}:${mediaId}`;
    const cached = this.media?.id === mediaId
      ? this.media
      : this.cache.get<EpisodicMediaView>(cacheKey);
    this.media = cached ?? null;
    this.isLoading = !cached;
    this.errorMessage = '';
    try {
      const fresh = await firstValueFrom(this.adapter.load(mediaId));
      if (this.destroyRef.destroyed || revision !== this.detailLoadRevision) return;
      this.media = fresh;
      this.cache.set(cacheKey, fresh);
      this.syncMediaStore(mediaId);
    } catch (error) {
      if (this.destroyRef.destroyed || revision !== this.detailLoadRevision) return;
      if (error instanceof HttpErrorResponse && error.status === 404) {
        this.mediaStore.removeItem(mediaId, this.config.kind);
        this.media = null;
        this.showError('This title is no longer in the catalog.');
      } else if (!cached) {
        this.showError(this.config.loadErrorLabel);
      } else if (afterEdit) {
        this.actions.error.set('Changes saved. Reopen this title to refresh its details.');
      }
    } finally {
      if (revision === this.detailLoadRevision) this.isLoading = false;
      this.cdr.markForCheck();
    }
  }

  private syncMediaStore(mediaId: number): void {
    const entry = this.libraryEntry;
    this.mediaStore.setLibraryEntry(mediaId, entry ? {
      id: entry.id,
      priority: entry.priority,
      rating: entry.rating,
      startDate: entry.startDate,
      endDate: entry.endDate,
      status: Number(entry.status ?? 1),
      timeSpend: entry.timeSpend,
      currentEpisode: entry.currentEpisode,
      currentWatchTimeMinutes: entry.currentWatchTimeMinutes,
    } : null, this.config.kind);
  }

  private showError(message: string): void {
    this.errorMessage = message;
    this.isLoading = false;
    this.cdr.markForCheck();
  }

  // ---------------------------------------------------------------------------
  // Admin / editor catalog actions
  // ---------------------------------------------------------------------------

  /** Status options passed through the shared catalog dialog input contract. */
  get watchStatusOptions() {
    return this.mediaView.statusOptions(this.mediaMode);
  }

  get canEditCatalog(): boolean {
    return this.auth.canEditCatalog();
  }

  private buildCatalogPatch(media: EpisodicMediaView, name: string, form: CreateMediaForm): CatalogPatch {
    return {
      name,
      description: form.description,
      releaseDate: form.releaseDate,
      genre: form.genre,
      episodeCount: form.episodeCount,
      expectedWatchTimePerEpisodeMinutes: form.expectedWatchTimePerEpisodeMinutes,
      expectedWatchTimeMinutes: form.expectedWatchTimeMinutes,
      image: form.cover ?? media.image,
    };
  }

  /** Maps the loaded view into the create-dialog form draft for editing. */
  private mediaToCreateForm(media: EpisodicMediaView): CreateMediaForm {
    const blank = emptyCreateForm();
    return {
      ...blank,
      name: media.name ?? '',
      description: media.description ?? '',
      releaseDate: toDateInputValue(media.releaseDate),
      genre: media.genre ?? '',
      episodeCount: media.episodeCount ?? null,
      expectedWatchTimePerEpisodeMinutes: media.expectedWatchTimePerEpisodeMinutes ?? null,
      expectedWatchTimeMinutes: media.expectedWatchTimeMinutes ?? null,
      createLibraryEntry: false,
      cover: media.image ?? null,
      coverPreviewUrl: null,
    };
  }

}
