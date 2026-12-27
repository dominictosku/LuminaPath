import { LibraryQueryService, LibrarySummary } from 'src/app/features/library/services/library-query.service';
import { collectMediaPages } from 'src/app/shared/services/media-pages';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit, ViewEncapsulation, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import {
  IonContent,
  IonIcon,
  IonRefresher,
  IonRefresherContent,
} from '@ionic/angular/standalone';
// `addIcons` populates Ionic's global icon registry. Sub-components only
// declare which icons they render, so the page is responsible for ensuring
// every name used by any descendant template (including ones bound from
// data like `StatMetric.icon` and `HealthFlag.icon`) is registered here.
import { catchError, finalize, forkJoin, of, Subscription } from 'rxjs';

import { MediaFilter } from 'src/app/core/entities/media-filter';
import { AnimeService } from '../../anime/services/anime.service';
import { Game } from '../../games/models/games.model';
import { GameService } from '../../games/services/game.service';
import { MovieService } from '../../movies/services/movie.service';
import { SeriesService } from '../../series/services/series.service';
import {
  BacklogItem,
  DonutSegment,
  GenreSlice,
  HealthFlag,
  HealthTone,
  KindBreakdown,
  RatingBucket,
  StatMetric,
  StatusSlice,
  TimeBar,
  TrendData,
} from '../models/statistic.model';
import { fromAnime, fromGame, fromMovie, fromSeries } from '../domain/statistic.mappers';
import {
  computeBreakdown,
  computeDonut,
  computeFlags,
  computeGenres,
  computeHealth,
  computeMetrics,
  computeRatingBuckets,
  computeStatusSlices,
  computeTimeBars,
  computeTrend,
} from '../domain/statistic.computations';
import { StatisticHeroComponent } from '../components/statistic-hero/statistic-hero.component';
import { StatisticMetricsComponent } from '../components/statistic-metrics/statistic-metrics.component';
import { StatisticMediaMixComponent } from '../components/statistic-media-mix/statistic-media-mix.component';
import { StatisticCompletionTrendComponent } from '../components/statistic-completion-trend/statistic-completion-trend.component';
import { StatisticRatingHistogramComponent } from '../components/statistic-rating-histogram/statistic-rating-histogram.component';
import { StatisticTimeByTypeComponent } from '../components/statistic-time-by-type/statistic-time-by-type.component';
import { StatisticTopGenresComponent } from '../components/statistic-top-genres/statistic-top-genres.component';
import { StatisticStatusMixComponent } from '../components/statistic-status-mix/statistic-status-mix.component';
import { StatisticHealthFlagsComponent } from '../components/statistic-health-flags/statistic-health-flags.component';
import { StatisticQuickWinsComponent } from '../components/statistic-quick-wins/statistic-quick-wins.component';
import { StatisticLongestCommitmentsComponent } from '../components/statistic-longest-commitments/statistic-longest-commitments.component';
import { StatisticTopRatedComponent } from '../components/statistic-top-rated/statistic-top-rated.component';
import { StatisticBreakdownComponent } from '../components/statistic-breakdown/statistic-breakdown.component';
import { StatisticPsnTrophiesComponent } from '../components/statistic-psn-trophies/statistic-psn-trophies.component';
import { StatisticMediaGalaxyComponent } from '../components/statistic-media-galaxy/statistic-media-galaxy.component';
import { RequestCache } from 'src/app/shared/services/request-cache.service';
import { PsnTrophyTotals, StatisticService } from '../services/statistic.service';
import { ReleasePlanComponent } from '../../release-calendar/components/release-plan.component';

type StatisticViewMode = 'charts' | 'galaxy';

type StatisticSnapshot = {
  items: BacklogItem[];
  summary?: LibrarySummary | null;
  releasePlanGames: Game[];
};

const STATISTIC_CACHE_KEY = 'statistic:items:v4';
const PSN_TROPHY_CACHE_KEY = 'statistic:psn-trophies';

@Component({
  selector: 'app-statistic',
  templateUrl: './statistic.page.html',
  styleUrls: ['./statistic.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // The statistic page ships a tightly themed visual system with selectors like
  // `.hero`, `.metric`, `.section-block`, `.legend`, `.stat-item`, etc. The 13
  // sub-components below use those class names, so loading the page SCSS
  // globally on this route avoids both duplication and per-component scoping
  // wrappers. Styles are added on activation and removed on destroy.
  encapsulation: ViewEncapsulation.None,
  imports: [
    IonContent,
    IonIcon,
    IonRefresher,
    IonRefresherContent,
    StatisticHeroComponent,
    StatisticMetricsComponent,
    StatisticMediaMixComponent,
    StatisticCompletionTrendComponent,
    StatisticRatingHistogramComponent,
    StatisticTimeByTypeComponent,
    StatisticTopGenresComponent,
    StatisticStatusMixComponent,
    StatisticHealthFlagsComponent,
    StatisticQuickWinsComponent,
    StatisticLongestCommitmentsComponent,
    StatisticTopRatedComponent,
    StatisticBreakdownComponent,
    StatisticPsnTrophiesComponent,
    StatisticMediaGalaxyComponent,
    ReleasePlanComponent,
  ],
})
export class StatisticPage implements OnInit {
  private readonly gameService = inject(GameService);
  private readonly animeService = inject(AnimeService);
  private readonly movieService = inject(MovieService);
  private readonly seriesService = inject(SeriesService);
  private readonly statisticService = inject(StatisticService);
  private readonly cache = inject(RequestCache);
  private readonly queries = inject(LibraryQueryService);
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly cdr = inject(ChangeDetectorRef);

  viewMode: StatisticViewMode = 'charts';
  pageActive = true;

  items: BacklogItem[] = [];
  releasePlanGames: Game[] = [];
  ownedItems: BacklogItem[] = [];
  backlogItems: BacklogItem[] = [];
  activeItems: BacklogItem[] = [];
  completedItems: BacklogItem[] = [];
  quickWins: BacklogItem[] = [];
  longCommitments: BacklogItem[] = [];
  topRated: BacklogItem[] = [];
  metrics: StatMetric[] = [];
  breakdown: KindBreakdown[] = [];
  flags: HealthFlag[] = [];
  healthScore = 100;
  healthTone: HealthTone = 'good';
  isLoading = true;
  errorMessage = '';

  donutSegments: DonutSegment[] = [];
  donutTotal = 0;
  ratingBuckets: RatingBucket[] = [];
  ratedCount = 0;
  averageRating = 0;
  trend: TrendData = { points: [], polyline: '', area: '', max: 0, total: 0, thisMonth: 0 };
  topGenres: GenreSlice[] = [];
  timeBars: TimeBar[] = [];
  statusSlices: StatusSlice[] = [];

  /**
   * PSN trophy totals — loaded in parallel with the catalogue data so
   * the bottom panel never gates the rest of the page. Null until the
   * first response (the panel is hidden in that window).
   */
  psnTrophyTotals: PsnTrophyTotals | null = null;

  private entered = false;
  private dataRequest?: Subscription;
  private trophiesRequest?: Subscription;
  hasSnapshot = false;

  ionViewWillEnter(): void {
    this.pageActive = true;
    if (this.entered) this.refreshPage();
    this.entered = true;
    this.cdr.markForCheck();
  }

  ionViewWillLeave(): void {
    this.pageActive = false;
    this.dataRequest?.unsubscribe();
    this.trophiesRequest?.unsubscribe();
    this.cdr.markForCheck();
  }

  ngOnInit(): void {
    if (this.route?.snapshot?.queryParamMap?.get('view') === 'galaxy') {
      this.viewMode = 'galaxy';
    }
    this.refreshPage();
  }

  setViewMode(mode: StatisticViewMode): void {
    if (this.viewMode === mode) return;
    this.viewMode = mode;
    this.cdr.markForCheck();
  }

  private refreshPage(): void {
    this.loadStatistic();
    this.loadPsnTrophies();
  }

  /**
   * Independent of the catalogue load — runs in parallel and updates the
   * trophy panel on its own. Cached so subsequent visits paint instantly.
   * Failures are silent because PSN totals are nice-to-have, not blocking.
   */
  private loadPsnTrophies(event?: CustomEvent): void {
    this.trophiesRequest?.unsubscribe();
    const cached = this.cache.get<PsnTrophyTotals>(PSN_TROPHY_CACHE_KEY);
    if (cached) {
      this.psnTrophyTotals = cached;
      if (!event && this.cache.isFresh(PSN_TROPHY_CACHE_KEY)) return;
    }

    this.trophiesRequest = this.statisticService.getPsnTrophyTotals().subscribe({
      next: (totals) => {
        this.psnTrophyTotals = totals;
        this.cache.set(PSN_TROPHY_CACHE_KEY, totals);
        this.cdr.markForCheck();
      },
      error: () => {
        // Leave whatever we had cached; if nothing was cached, the
        // panel just stays hidden. PSN sync may not be set up yet —
        // not an error worth surfacing on the page.
        if (!cached) this.psnTrophyTotals = null;
        this.cdr.markForCheck();
      },
    });
  }

  loadStatistic(event?: CustomEvent, force = false): void {
    this.dataRequest?.unsubscribe();
    this.errorMessage = '';
    // Pull-to-refresh should re-fetch the trophy totals too, otherwise
    // a user who just synced PSN won't see the new counts until they
    // navigate away and back.
    if (event) this.loadPsnTrophies(event);
    // Stale-while-revalidate: paint cached items immediately so repeat
    // visits don't flash skeletons across 13 sub-components.
    const cached = this.cache.get<StatisticSnapshot>(STATISTIC_CACHE_KEY);
    this.hasSnapshot = !!cached;
    if (cached) {
      this.items = cached.items;
      this.releasePlanGames = cached.releasePlanGames;
      this.buildStatistics(cached.summary);
      this.isLoading = false;
      if (!event && !force && this.cache.isFresh(STATISTIC_CACHE_KEY)) {
        return;
      }
    } else {
      this.isLoading = true;
    }

    const filter = new MediaFilter();
    filter.MyMedia = true;
    this.dataRequest = forkJoin({
      summary: this.queries.summary().pipe(catchError(() => of(null))),
      games: collectMediaPages(this.gameService),
      animes: collectMediaPages(this.animeService, filter),
      movies: collectMediaPages(this.movieService, filter),
      series: collectMediaPages(this.seriesService, filter),
    }).pipe(finalize(() => this.completeRefresh(event))).subscribe({
      next: ({ summary, games, animes, movies, series }) => {
        this.releasePlanGames = games.data ?? [];
        this.items = [
          ...this.releasePlanGames.map(fromGame),
          ...(animes.data ?? []).map(fromAnime),
          ...(movies.data ?? []).map(fromMovie),
          ...(series.data ?? []).map(fromSeries),
        ];
        this.cache.set(STATISTIC_CACHE_KEY, {
          summary, items: this.items,
          releasePlanGames: this.releasePlanGames,
        });
        this.hasSnapshot = true;
        this.buildStatistics(summary);
        this.isLoading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.errorMessage = cached
          ? 'Refresh failed. Showing your last saved statistics.'
          : 'Statistics could not be loaded.';
        this.isLoading = false;
        this.cdr.markForCheck();
      },
    });
  }

  /**
   * Recompute every derived dataset. Order matters: breakdown feeds the donut
   * and time bars; trend feeds the metrics card; everything funnels into the
   * final metrics + flags so they pick up the latest counts.
   */
  private buildStatistics(summary?: LibrarySummary | null): void {
    this.ownedItems = this.items.filter((item) => item.status >= 0);
    this.completedItems = this.ownedItems.filter((item) => item.completed);
    this.activeItems = this.ownedItems.filter((item) => item.active);
    this.backlogItems = this.ownedItems.filter((item) => !item.completed && !item.dropped && item.remainingHours > 0);
    this.quickWins = [...this.backlogItems]
      .filter((item) => item.remainingHours <= 12)
      .sort((a, b) => a.remainingHours - b.remainingHours)
      .slice(0, 5);
    this.longCommitments = [...this.backlogItems]
      .sort((a, b) => b.remainingHours - a.remainingHours)
      .slice(0, 5);
    this.topRated = [...this.ownedItems]
      .filter((item) => item.rating != null && item.rating > 0)
      .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
      .slice(0, 5);

    const remainingHours = this.backlogItems.reduce((sum, item) => sum + item.remainingHours, 0);
    const estimatedHours = this.ownedItems.reduce((sum, item) => sum + item.estimatedHours, 0);
    const consumedHours = this.ownedItems.reduce((sum, item) => sum + item.consumedHours, 0);
    const completionRate = this.ownedItems.length
      ? Math.round((this.completedItems.length / this.ownedItems.length) * 100)
      : 0;

    const health = computeHealth(this.ownedItems, this.activeItems, this.backlogItems, this.quickWins, remainingHours, completionRate);
    this.healthScore = health.score;
    this.healthTone = health.tone;

    this.breakdown = computeBreakdown(this.ownedItems);
    const donut = computeDonut(this.breakdown, this.ownedItems.length);
    this.donutSegments = donut.segments;
    this.donutTotal = donut.total;

    const ratings = computeRatingBuckets(this.ownedItems);
    this.ratingBuckets = ratings.buckets;
    this.ratedCount = ratings.count;
    this.averageRating = ratings.average;

    this.trend = computeTrend(this.completedItems);
    this.topGenres = computeGenres(this.ownedItems);
    this.timeBars = computeTimeBars(this.breakdown);
    this.statusSlices = computeStatusSlices(this.ownedItems);

    const missingEstimates = this.breakdown.reduce((total, row) => total + row.missingEstimates, 0);
    this.metrics = computeMetrics({
      missingEstimates,
      healthScore: this.healthScore,
      remainingHours,
      consumedHours,
      estimatedHours,
      completionRate,
      ownedCount: summary?.total ?? this.ownedItems.length,
      completedCount: summary?.completed ?? this.completedItems.length,
      activeCount: summary?.active ?? this.activeItems.length,
      backlogCount: this.backlogItems.length,
      topGenre: this.topGenres[0],
      ratedCount: this.ratedCount,
      averageRating: this.averageRating,
      trendThisMonth: this.trend.thisMonth,
    });

    this.flags = computeFlags(this.activeItems, this.backlogItems, this.quickWins, remainingHours, completionRate, missingEstimates);
  }

  private completeRefresh(event?: CustomEvent): void {
    const target = event?.target as HTMLIonRefresherElement | undefined;
    target?.complete();
  }
}
