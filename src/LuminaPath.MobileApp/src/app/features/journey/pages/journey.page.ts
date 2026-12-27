import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { IonContent, IonIcon } from '@ionic/angular/standalone';
import { Subscription, catchError, forkJoin, from, of } from 'rxjs';

import { MediaFilter } from 'src/app/core/entities/media-filter';
import { collectMediaPages } from 'src/app/shared/services/media-pages';
import { RequestCache } from 'src/app/shared/services/request-cache.service';
import { AnimeService } from '../../anime/services/anime.service';
import { GameService } from '../../games/services/game.service';
import { MovieService } from '../../movies/services/movie.service';
import { QuestBoardService } from '../../quests/services/quest-board.service';
import { BrowseService } from '../../release-calendar/services/browse.service';
import { SeriesService } from '../../series/services/series.service';
import { fromAnime, fromGame, fromMovie, fromSeries } from '../../statistics/domain/statistic.mappers';
import {
  buildJourneyPathData,
  collectJourneyMilestones,
  filterJourneyMilestones,
} from '../domain/journey-timeline.builder';
import {
  JOURNEY_CATEGORY_COLORS,
  JourneyCategory,
  JourneyMilestone,
  PositionedMilestone,
} from '../models/journey.model';
import { JourneyHoverEvent, JourneyPathScene } from '../components/journey-canvas/journey-path.scene';

type CategoryOption = {
  value: JourneyCategory | null;
  label: string;
  color: string | null;
};

const CATEGORY_OPTIONS: readonly CategoryOption[] = [
  { value: null, label: 'All', color: null },
  { value: 'media', label: 'Media', color: JOURNEY_CATEGORY_COLORS.media },
  { value: 'quest', label: 'Quests', color: JOURNEY_CATEGORY_COLORS.quest },
  { value: 'achievement', label: 'Achievements', color: JOURNEY_CATEGORY_COLORS.achievement },
  { value: 'release', label: 'Releases', color: JOURNEY_CATEGORY_COLORS.release },
];

const JOURNEY_CACHE_KEY = 'journey:milestones:v1';

/**
 * The LuminaPath Living Timeline page: a navigable 3D winding ribbon through
 * past media completions, quest milestones, and upcoming releases on the horizon.
 */
@Component({
  selector: 'app-journey-page',
  templateUrl: './journey.page.html',
  styleUrl: './journey.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, IonContent, IonIcon],
})
export class JourneyPage implements OnInit, AfterViewInit, OnDestroy {
  private readonly gameService = inject(GameService);
  private readonly animeService = inject(AnimeService);
  private readonly movieService = inject(MovieService);
  private readonly seriesService = inject(SeriesService);
  private readonly questBoardService = inject(QuestBoardService);
  private readonly browseService = inject(BrowseService);
  private readonly cache = inject(RequestCache);

  @ViewChild('stage', { static: true }) private readonly stageRef!: ElementRef<HTMLElement>;
  @ViewChild('canvas', { static: true }) private readonly canvasRef!: ElementRef<HTMLCanvasElement>;

  protected readonly categoryOptions = CATEGORY_OPTIONS;
  protected readonly allMilestones = signal<JourneyMilestone[]>([]);
  protected readonly activeCategory = signal<JourneyCategory | null>(null);
  protected readonly selectedMilestone = signal<PositionedMilestone | null>(null);
  protected readonly hoverState = signal<JourneyHoverEvent | null>(null);
  protected readonly progress = signal(0.5);
  protected readonly autoGlide = signal(false);
  protected readonly isLoading = signal(true);
  protected readonly errorMessage = signal('');
  protected readonly webglUnavailable = signal(false);

  protected readonly filteredMilestones = computed(() =>
    filterJourneyMilestones(this.allMilestones(), this.activeCategory()),
  );

  protected readonly pathData = computed(() => buildJourneyPathData(this.filteredMilestones()));

  protected readonly categoryCounts = computed<Record<string, number>>(() => {
    const all = this.allMilestones();
    return {
      all: all.length,
      media: all.filter((m) => m.category === 'media').length,
      quest: all.filter((m) => m.category === 'quest').length,
      achievement: all.filter((m) => m.category === 'achievement').length,
      release: all.filter((m) => m.category === 'release').length,
    };
  });

  protected readonly currentEraLabel = computed(() => {
    const t = this.progress();
    const nowT = this.pathData().nowT;
    if (Math.abs(t - nowT) < 0.06) return 'Today';
    return t < nowT ? 'Past Journey' : 'Future Horizon';
  });

  protected readonly nearestMilestone = computed<PositionedMilestone | null>(() => {
    const items = this.pathData().milestones;
    if (!items.length) return null;
    const t = this.progress();
    let best = items[0];
    let bestDist = Math.abs(best.t - t);
    for (let i = 1; i < items.length; i++) {
      const dist = Math.abs(items[i].t - t);
      if (dist < bestDist) {
        best = items[i];
        bestDist = dist;
      }
    }
    return best;
  });

  private scene: JourneyPathScene | null = null;
  private initialized = false;
  private hasPositionedInitial = false;
  private loadSub?: Subscription;
  private entered = false;

  constructor() {
    effect(() => {
      const data = this.pathData();
      if (!this.initialized || !this.scene) return;
      const shouldJump = !this.hasPositionedInitial && data.milestones.length > 0;
      if (shouldJump) this.hasPositionedInitial = true;
      this.scene.setPathData(data, shouldJump);
      const selected = this.selectedMilestone();
      if (selected && !data.milestones.some((m) => m.id === selected.id)) {
        this.selectedMilestone.set(null);
      }
    });
  }

  ngOnInit(): void {
    this.loadJourney();
  }

  ngAfterViewInit(): void {
    const scene = new JourneyPathScene({
      onHover: (event) => this.hoverState.set(event),
      onSelect: (milestone) => {
        this.selectedMilestone.set(milestone);
        if (milestone) this.autoGlide.set(false);
      },
      onProgressChange: (value) => this.progress.set(value),
    });

    const ok = scene.init(this.canvasRef.nativeElement, this.stageRef.nativeElement);
    if (!ok) {
      this.webglUnavailable.set(true);
      return;
    }

    this.scene = scene;
    this.initialized = true;
    const data = this.pathData();
    const hasItems = data.milestones.length > 0;
    if (hasItems) this.hasPositionedInitial = true;
    scene.setPathData(data, true);
  }

  ionViewWillEnter(): void {
    this.scene?.setPaused(false);
    if (this.entered) {
      this.loadJourney();
    }
    this.entered = true;
  }

  ionViewWillLeave(): void {
    this.scene?.setPaused(true);
    this.loadSub?.unsubscribe();
  }

  ngOnDestroy(): void {
    this.loadSub?.unsubscribe();
    this.scene?.dispose();
    this.scene = null;
    this.initialized = false;
  }

  loadJourney(force = false): void {
    this.loadSub?.unsubscribe();
    this.errorMessage.set('');

    const cached = this.cache.get<JourneyMilestone[]>(JOURNEY_CACHE_KEY);
    if (cached) {
      this.allMilestones.set(cached);
      this.isLoading.set(false);
      if (!force && this.cache.isFresh(JOURNEY_CACHE_KEY)) {
        return;
      }
    } else {
      this.isLoading.set(true);
    }

    const filter = new MediaFilter();
    filter.MyMedia = true;

    this.loadSub = forkJoin({
      games: collectMediaPages(this.gameService).pipe(catchError(() => of(null))),
      animes: collectMediaPages(this.animeService, filter).pipe(catchError(() => of(null))),
      movies: collectMediaPages(this.movieService, filter).pipe(catchError(() => of(null))),
      series: collectMediaPages(this.seriesService, filter).pipe(catchError(() => of(null))),
      board: from(this.questBoardService.getBoard()).pipe(catchError(() => of(null))),
      gameReleases: this.browseService.getGameReleases().pipe(catchError(() => of([]))),
      animeReleases: this.browseService.getAnimeReleases().pipe(catchError(() => of([]))),
    }).subscribe({
      next: ({ games, animes, movies, series, board, gameReleases, animeReleases }) => {
        const allFailed = !games && !animes && !movies && !series && !board
          && !gameReleases.length && !animeReleases.length;
        if (allFailed && !cached) {
          this.errorMessage.set('Your journey could not be loaded.');
          this.isLoading.set(false);
          return;
        }

        const media = [
          ...(games?.data ?? []).map(fromGame),
          ...(animes?.data ?? []).map(fromAnime),
          ...(movies?.data ?? []).map(fromMovie),
          ...(series?.data ?? []).map(fromSeries),
        ].filter((item) => item.status >= 0);

        const milestones = collectJourneyMilestones({
          media,
          quests: board?.quests ?? [],
          achievements: board?.achievements ?? [],
          gameReleases: gameReleases ?? [],
          animeReleases: animeReleases ?? [],
        });

        this.allMilestones.set(milestones);
        this.cache.set(JOURNEY_CACHE_KEY, milestones);
        this.isLoading.set(false);
      },
      error: () => {
        this.errorMessage.set(
          cached
            ? 'Refresh failed. Showing your last saved journey.'
            : 'Your journey could not be loaded.',
        );
        this.isLoading.set(false);
      },
    });
  }

  setCategory(category: JourneyCategory | null): void {
    if (this.activeCategory() === category) return;
    this.activeCategory.set(category);
    this.selectedMilestone.set(null);
  }

  jumpTo(target: 'start' | 'today' | 'horizon'): void {
    this.autoGlide.set(false);
    this.scene?.setAutoGlide(false);
    this.selectedMilestone.set(null);
    this.scene?.focusMilestone(null);

    const t = target === 'start'
      ? 0.02
      : target === 'horizon'
        ? 0.92
        : Math.max(0, this.pathData().nowT - 0.055);
    this.progress.set(t);
    this.scene?.setProgress(t);
  }

  onScrub(rawValue: string): void {
    const value = Number(rawValue);
    if (!Number.isFinite(value)) return;
    this.autoGlide.set(false);
    this.scene?.setAutoGlide(false);
    this.selectedMilestone.set(null);
    this.scene?.focusMilestone(null);
    this.progress.set(value);
    this.scene?.setProgress(value);
  }

  toggleAutoGlide(): void {
    const next = !this.autoGlide();
    if (next) {
      this.selectedMilestone.set(null);
      this.scene?.focusMilestone(null);
      if (this.progress() >= 0.97) {
        this.progress.set(0.02);
        this.scene?.setProgress(0.02, true);
      }
    }
    this.autoGlide.set(next);
    this.scene?.setAutoGlide(next);
  }

  stepMilestone(delta: 1 | -1): void {
    const list = this.pathData().milestones;
    if (!list.length) return;
    const current = this.selectedMilestone();
    let index = current ? list.findIndex((item) => item.id === current.id) : -1;
    if (index < 0) {
      const nearest = this.nearestMilestone();
      index = nearest ? list.findIndex((item) => item.id === nearest.id) : 0;
    } else {
      index = (index + delta + list.length) % list.length;
    }
    const target = list[index];
    this.selectedMilestone.set(target);
    this.autoGlide.set(false);
    this.scene?.focusMilestone(target.id);
  }

  closeInspector(): void {
    this.selectedMilestone.set(null);
    this.scene?.focusMilestone(null);
  }

  categoryCount(value: JourneyCategory | null): number {
    return this.categoryCounts()[value ?? 'all'] ?? 0;
  }
}
