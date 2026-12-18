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
  ActionSheetController,
  AlertController,
  IonBadge,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonProgressBar,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular/standalone';
import { firstValueFrom } from 'rxjs';
import { AuthService } from 'src/app/core/auth/services/auth.service';
import { mediaImageUrl } from 'src/app/shared/utils/media-url';
import { formatHoursMinutes, formatShortDate } from 'src/app/shared/utils/format';
import { serializeDate, toDateInputValue } from 'src/app/shared/utils/date-helpers';
import { goBackOrHome } from 'src/app/shared/utils/navigation';
import { extractErrorMessage } from 'src/app/shared/utils/extract-error';
import { MEDIA_MODE_OPTIONS, MediaModeOption } from 'src/app/shared/services/media-mode.service';
import { RequestCache } from 'src/app/shared/services/request-cache.service';
import { DetailTabOption, DetailTabsComponent } from 'src/app/shared/components/detail-tabs/detail-tabs.component';
import { MediaAvailabilityComponent } from 'src/app/shared/components/media-availability/media-availability.component';
import { MediaVideosComponent } from 'src/app/shared/components/media-videos/media-videos.component';
import { CompletionCardService } from 'src/app/shared/services/completion-card.service';
import { LibraryEntryDetails } from '../../models/media-item.model';
import { watchStatusLabel } from '../../models/library-status.model';
import { MediaLibraryViewService } from '../../services/media-library-view.service';
import { MediaStore } from '../../state/media.store';
import { CatalogEditController } from '../../services/catalog-edit.controller';
import { LibraryCreateDialogComponent } from '../../components/library-create-dialog/library-create-dialog.component';
import {
  CreateMediaForm,
  emptyCreateForm,
} from '../../components/library-create-dialog/library-create-dialog.model';
import { EPISODIC_MEDIA_ADAPTER, EPISODIC_MEDIA_CONFIG } from './episodic-media.tokens';
import {
  CatalogPatch,
  EpisodicLibraryEntry,
  EpisodicMediaSummary,
  EpisodicMediaView,
} from './episodic-media.types';

@Component({
  selector: 'app-episodic-media-details',
  templateUrl: './episodic-media-details.page.html',
  styleUrls: ['./episodic-media-details.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DetailCoverComponent,
    RouterLink,
    IonBadge,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonIcon,
    IonProgressBar,
    IonSpinner,
    IonTitle,
    IonToolbar,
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
  private readonly alertController = inject(AlertController);
  private readonly actionSheetController = inject(ActionSheetController);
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
  isUpdatingLibrary = false;
  headerCondensed = false;
  selectedTab: 'overview' | 'gallery' = 'overview';
  completionCardMessage = '';

  /** Owns the admin edit-dialog + delete-confirm flow for the catalog entry. */
  readonly catalogEdit = new CatalogEditController<EpisodicMediaView>(
    this.alertController,
    this.mediaStore,
    this.router,
    {
      canEdit: () => this.canEditCatalog,
      entity: () => this.media,
      id: (media) => media.id,
      name: (media) => media.name,
      isInLibrary: () => this.isInLibrary,
      toForm: (media) => this.mediaToCreateForm(media),
      saveEdit: (media, name, form) =>
        this.adapter.updateCatalog(media.id, this.buildCatalogPatch(media, name, form), media),
      deleteEntity: (media) => this.adapter.deleteCatalog(media.id),
      reload: (media) => this.loadMedia(media.id),
      reportError: (message) => {
        this.errorMessage = message;
        this.cdr.markForCheck();
      },
      labels: { singular: this.mediaMode.singular },
    },
  );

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

  get primaryActionDisabled(): boolean {
    return false;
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
    const mediaId = this.media?.id;
    if (!mediaId || this.isUpdatingLibrary) return;
    this.isUpdatingLibrary = true;
    try {
      await firstValueFrom(
        this.adapter.add(mediaId, {
          status: 1,
          timeSpend: null,
          rating: null,
          startDate: null,
          endDate: null,
          currentEpisode: 0,
        }),
      );
      await this.loadMedia(mediaId);
    } catch {
      // silent
    } finally {
      this.isUpdatingLibrary = false;
      this.cdr.markForCheck();
    }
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
      await this.updateLibrary({ currentEpisode: 0, status: 2 });
      return;
    }
    if (this.totalEpisodes > 0 && this.currentEpisode >= this.totalEpisodes) {
      await this.markComplete();
      return;
    }
    await this.watchNextEpisode();
  }

  async watchNextEpisode(): Promise<void> {
    if (this.isUpdatingLibrary) return;
    const next = this.currentEpisode + 1;
    const total = this.totalEpisodes;
    const reachedEnd = total > 0 && next >= total;
    const status = reachedEnd ? 3 : Math.max(2, Number(this.libraryEntry?.status ?? 1));
    await this.updateLibrary({
      currentEpisode: next,
      status,
      endDate: reachedEnd && !this.libraryEntry?.endDate ? new Date().toISOString() : undefined,
    });
  }

  async markComplete(): Promise<void> {
    if (this.isUpdatingLibrary) return;
    const total = this.totalEpisodes;
    await this.updateLibrary({
      currentEpisode: total > 0 ? total : this.currentEpisode,
      status: 3,
      endDate: this.libraryEntry?.endDate ? undefined : new Date().toISOString(),
    });
  }

  async openMoreMenu(): Promise<void> {
    if (!this.isInLibrary) return;

    const sheet = await this.actionSheetController.create({
      header: this.media?.name ?? this.config.optionsHeaderFallback,
      cssClass: 'media-action-sheet',
      buttons: [
        {
          text: 'Remove from library',
          role: 'destructive',
          icon: 'trash-outline',
          handler: () => {
            void this.confirmRemoveFromLibrary();
          },
        },
        {
          text: 'Cancel',
          role: 'cancel',
        },
      ],
    });
    await sheet.present();
  }

  async confirmRemoveFromLibrary(): Promise<void> {
    if (!this.isInLibrary || this.isUpdatingLibrary) return;

    const alert = await this.alertController.create({
      header: 'Remove from library?',
      subHeader: this.media?.name ?? undefined,
      message: this.config.removeMessage,
      cssClass: 'media-confirm-alert',
      buttons: [
        { text: 'Keep', role: 'cancel' },
        {
          text: 'Remove',
          role: 'destructive',
          cssClass: 'media-confirm-alert__destructive',
          handler: () => {
            void this.removeFromLibrary();
          },
        },
      ],
    });
    await alert.present();
  }

  goBack(): void {
    if (this.isModal) {
      this.dismiss.emit();
      return;
    }
    goBackOrHome(this.location, this.router);
  }

  private async removeFromLibrary(): Promise<void> {
    const mediaId = this.media?.id;
    const libraryEntryId = this.libraryEntryId;
    if (!mediaId || libraryEntryId == null || this.isUpdatingLibrary) return;

    this.isUpdatingLibrary = true;
    this.cdr.markForCheck();
    try {
      await firstValueFrom(this.adapter.delete(libraryEntryId));
      await this.loadMedia(mediaId);
    } catch {
      // silent
    } finally {
      this.isUpdatingLibrary = false;
      this.cdr.markForCheck();
    }
  }

  private async updateLibrary(patch: Partial<LibraryEntryDetails>): Promise<void> {
    const mediaId = this.media?.id;
    const libraryEntryId = this.libraryEntryId;
    const entry = this.libraryEntry;
    if (!mediaId || libraryEntryId == null || entry == null || this.isUpdatingLibrary) return;

    this.isUpdatingLibrary = true;
    try {
      await firstValueFrom(
        this.adapter.update(libraryEntryId, mediaId, {
          status: patch.status ?? Number(entry.status ?? 1),
          timeSpend: patch.timeSpend ?? entry.timeSpend ?? null,
          rating: patch.rating ?? entry.rating ?? null,
          startDate: patch.startDate ?? serializeDate(entry.startDate),
          endDate: patch.endDate ?? serializeDate(entry.endDate),
          currentEpisode: patch.currentEpisode ?? Number(entry.currentEpisode ?? 0),
        }),
      );
      await this.loadMedia(mediaId);
    } catch {
      // silent
    } finally {
      this.isUpdatingLibrary = false;
      this.cdr.markForCheck();
    }
  }

  private async loadMedia(mediaId: number): Promise<void> {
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
      if (revision !== this.detailLoadRevision) return;
      this.media = fresh;
      this.cache.set(cacheKey, fresh);
      this.syncMediaStore(mediaId);
    } catch {
      if (revision === this.detailLoadRevision && !cached) {
        this.showError(this.config.loadErrorLabel);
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
