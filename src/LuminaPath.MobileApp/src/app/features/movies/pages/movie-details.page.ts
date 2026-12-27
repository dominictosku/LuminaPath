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
import { ActivatedRoute, Router } from '@angular/router';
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
import { Movie } from '../models/movies.model';
import { MyMovieService } from '../services/my-movie.service';
import { MovieService } from '../services/movie.service';
import { AuthService } from 'src/app/core/auth/services/auth.service';
import { MediaStore } from 'src/app/features/library/state/media.store';
import { MediaDetailToolbarComponent } from 'src/app/features/library/components/media-detail-toolbar/media-detail-toolbar.component';
import { MediaDetailController } from 'src/app/features/library/services/media-detail.controller';
import { LibraryCreateDialogComponent } from 'src/app/features/library/components/library-create-dialog/library-create-dialog.component';
import {
  CreateMediaForm,
  emptyCreateForm,
} from 'src/app/features/library/components/library-create-dialog/library-create-dialog.model';
import { MEDIA_MODE_OPTIONS, MediaModeOption } from 'src/app/shared/services/media-mode.service';
import { MediaLibraryViewService } from 'src/app/features/library/services/media-library-view.service';
import { RequestCache } from 'src/app/shared/services/request-cache.service';
import { extractErrorMessage } from 'src/app/shared/utils/extract-error';
import { formatHoursMinutes, formatShortDate } from 'src/app/shared/utils/format';
import { toDateInputValue } from 'src/app/shared/utils/date-helpers';
import { goBackOrHome } from 'src/app/shared/utils/navigation';
import { watchStatusLabel } from 'src/app/features/library/models/library-status.model';
import { mediaImageUrl } from 'src/app/shared/utils/media-url';
import { DetailTabOption, DetailTabsComponent } from 'src/app/shared/components/detail-tabs/detail-tabs.component';
import { MediaAvailabilityComponent } from 'src/app/shared/components/media-availability/media-availability.component';
import { MediaVideosComponent } from 'src/app/shared/components/media-videos/media-videos.component';
import { CompletionCardService } from 'src/app/shared/services/completion-card.service';

@Component({
  selector: 'app-movie-details',
  templateUrl: './movie-details.page.html',
  styleUrls: ['./movie-details.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DetailCoverComponent,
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
export class MovieDetailsPage implements OnInit, OnChanges {
  @Input() movieId?: number | string | null;
  @Input() isModal = false;
  @Output() dismiss = new EventEmitter<void>();

  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly movieService = inject(MovieService);
  private readonly myMovieService = inject(MyMovieService);
  private readonly mediaStore = inject(MediaStore);
  private readonly mediaView = inject(MediaLibraryViewService);
  private readonly cache = inject(RequestCache);
  private readonly completionCard = inject(CompletionCardService);
  private readonly cdr = inject(ChangeDetectorRef);
  readonly auth = inject(AuthService);

  /** Catalog dialog needs a MediaModeOption — this page is movies-only. */
  readonly moviesMode: MediaModeOption =
    MEDIA_MODE_OPTIONS.find((option) => option.id === 'movies') ?? MEDIA_MODE_OPTIONS[0];
  readonly detailTabs: readonly DetailTabOption[] = [
    { value: 'overview', label: 'Overview' },
    { value: 'gallery', label: 'Gallery' },
  ];

  movie: Movie | null = null;
  private detailLoadRevision = 0;
  isLoading = true;
  errorMessage = '';
  selectedTab: 'overview' | 'gallery' = 'overview';
  completionCardMessage = '';

  readonly actions = new MediaDetailController<Movie>({
    mode: this.moviesMode,
    entity: () => this.movie,
    libraryEntryId: () => this.movie?.myMovies?.id ?? null,
    removeEntry: id => this.myMovieService.delete(id),
    removeMessage: 'This permanently removes your watch progress, dates and rating. The movie stays in the catalog.',
    canEdit: () => this.canEditCatalog,
    toForm: movie => this.movieToCreateForm(movie),
    saveEdit: (movie, name, form) => this.movieService.put(movie.id, this.buildCatalogPut(movie, name, form)),
    deleteEntity: movie => this.movieService.delete(movie.id),
    reload: movie => this.loadMovie(movie.id, true),
    close: () => {
      ++this.detailLoadRevision;
      this.goBack();
    },
  });

  async ngOnInit(): Promise<void> {
    const movieId = Number(this.movieId ?? this.route.snapshot.paramMap.get('movieId'));
    if (!Number.isInteger(movieId) || movieId <= 0) {
      this.showError('Movie not found.');
      return;
    }

    this.selectedTab = 'overview';
    await this.loadMovie(movieId);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['movieId'] && !changes['movieId'].firstChange && this.movieId != null) {
      const id = Number(this.movieId);
      if (Number.isInteger(id) && id > 0) {
        this.selectedTab = 'overview';
        void this.loadMovie(id);
      }
    }
  }

  get isInLibrary(): boolean {
    return !!this.movie?.myMovies;
  }

  get libraryStatusLabel(): string {
    return this.isInLibrary ? 'Already in your library' : 'Not in library';
  }

  get statusLabel(): string {
    const status = this.movie?.myMovies?.status;
    return status == null ? 'Catalog' : watchStatusLabel(Number(status));
  }

  get releaseLabel(): string {
    return formatShortDate(this.movie?.releaseDate);
  }

  get watchTimeLabel(): string {
    return formatHoursMinutes(this.movie?.expectedWatchTimeMinutes);
  }

  get watchedLabel(): string {
    const minutes = this.movie?.myMovies?.currentWatchTimeMinutes;
    return minutes ? formatHoursMinutes(minutes) : '0m';
  }

  get progress(): number {
    const expected = Number(this.movie?.expectedWatchTimeMinutes) || 0;
    const watched = Number(this.movie?.myMovies?.currentWatchTimeMinutes) || 0;
    return expected > 0 ? Math.min(100, Math.round((watched / expected) * 100)) : 0;
  }

  get canShareCompletionCard(): boolean {
    return this.isInLibrary && Number(this.movie?.myMovies?.status ?? -1) === 3;
  }

  imageUrl(): string {
    return mediaImageUrl(this.movie?.image);
  }

  goBack(): void {
    if (this.isModal) {
      this.dismiss.emit();
      return;
    }
    goBackOrHome(this.location, this.router);
  }

  setDetailTab(value: unknown): void {
    this.selectedTab = value === 'gallery' ? 'gallery' : 'overview';
  }

  async addToLibrary(): Promise<void> {
    const id = this.movie?.id;
    if (!id || this.isInLibrary) return;
    await this.actions.updateLibrary(
      () => this.myMovieService.addToLibrary(id, { status: 1, timeSpend: null }),
      'Could not add this movie to your library. Please try again.',
    );
  }

  editTracking(): void {
    if (!this.movie || this.actions.busy) return;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { mediaKind: 'movies', mediaId: null, editMediaId: this.movie.id },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  async exportCompletionCard(): Promise<void> {
    if (!this.movie || !this.canShareCompletionCard) {
      return;
    }

    this.completionCardMessage = '';
    try {
      const fileName = await this.completionCard.export({
        title: this.movie.name,
        kindLabel: 'Movie',
        statusLabel: this.statusLabel,
        coverUrl: this.imageUrl(),
        rating: this.movie.myMovies?.rating ?? null,
        completedAt: this.movie.myMovies?.endDate ?? null,
        detailLines: [
          this.releaseLabel,
          this.watchTimeLabel,
          this.watchedLabel,
        ],
      });
      this.completionCardMessage = `Saved ${fileName}.`;
    } catch (error) {
      this.completionCardMessage = extractErrorMessage(error, 'Completion card could not be exported.');
    } finally {
      this.cdr.markForCheck();
    }
  }

  private async loadMovie(movieId: number, afterEdit = false): Promise<void> {
    if (this.movie?.id !== movieId) {
      this.actions.error.set('');
      this.completionCardMessage = '';
    }
    const revision = ++this.detailLoadRevision;
    const cacheKey = `media:movies:${movieId}`;
    const cached = this.movie?.id === movieId
      ? this.movie
      : this.cache.get<Movie>(cacheKey);
    this.movie = cached ?? null;
    this.isLoading = !cached;
    this.errorMessage = '';
    try {
      const fresh = await firstValueFrom(this.movieService.get(movieId));
      if (this.destroyRef.destroyed || revision !== this.detailLoadRevision) return;
      this.movie = fresh;
      this.cache.set(cacheKey, fresh);
      this.syncMediaStore(movieId);
    } catch (error) {
      if (this.destroyRef.destroyed || revision !== this.detailLoadRevision) return;
      if (error instanceof HttpErrorResponse && error.status === 404) {
        this.mediaStore.removeItem(movieId, 'movies');
        this.movie = null;
        this.showError('This movie is no longer in the catalog.');
      } else if (!cached) {
        this.showError('Movie could not be loaded.');
      } else if (afterEdit) {
        this.actions.error.set('Changes saved. Reopen this title to refresh its details.');
      }
    } finally {
      if (revision === this.detailLoadRevision) this.isLoading = false;
      this.cdr.markForCheck();
    }
  }

  private syncMediaStore(movieId: number): void {
    const entry = this.movie?.myMovies ?? null;
    this.mediaStore.setLibraryEntry(movieId, entry ? {
      id: entry.id,
      priority: entry.priority,
      rating: entry.rating,
      startDate: entry.startDate,
      endDate: entry.endDate,
      status: Number(entry.status ?? 1),
      timeSpend: entry.timeSpend,
      currentWatchTimeMinutes: entry.currentWatchTimeMinutes,
    } : null, 'movies');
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
    return this.mediaView.statusOptions(this.moviesMode);
  }

  /** Admins and editors can mutate the shared catalog entry from here. */
  get canEditCatalog(): boolean {
    return this.auth.canEditCatalog();
  }

  /**
   * Build the PUT payload from scratch — do NOT spread `this.movie`.
   * Echoing back the navigation collections (myMovies) makes EF try to
   * upsert personal entries and trips FK_MyMovies_AspNetUsers_LuminaUserId.
   */
  private buildCatalogPut(movie: Movie, name: string, form: CreateMediaForm): Movie {
    return Object.assign(new Movie(), {
      id: movie.id,
      name,
      description: form.description,
      releaseDate: form.releaseDate || movie.releaseDate,
      genre: form.genre,
      expectedWatchTimeMinutes: form.expectedWatchTimeMinutes,
      image: form.cover ?? movie.image,
      myMovies: null,
    });
  }

  /** Maps the loaded Movie into the create-dialog form draft for editing. */
  private movieToCreateForm(movie: Movie): CreateMediaForm {
    const blank = emptyCreateForm();
    return {
      ...blank,
      name: movie.name ?? '',
      description: movie.description ?? '',
      releaseDate: toDateInputValue(movie.releaseDate),
      genre: movie.genre ?? '',
      expectedWatchTimeMinutes: movie.expectedWatchTimeMinutes ?? null,
      createLibraryEntry: false,
      cover: movie.image ?? null,
      coverPreviewUrl: null,
    };
  }
}
