import { Game, MyGame } from 'src/app/media/models/games.model';
import { Movie, MyMovie } from 'src/app/media/models/movies.model';
import { GameStatus, WatchStatus } from 'src/app/media/models/library-status.model';
import { SpyObj, createSpyObj, flushMicrotasks } from 'src/app/testing/vitest-helpers';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideIonicAngular } from '@ionic/angular/standalone';
import { RequestCache } from 'src/app/core/services/request-cache.service';
import { of, throwError } from 'rxjs';

import { PaginateResult } from 'src/app/core/entities/paginated-result';
import { AnimeService } from 'src/app/media/services/anime.service';
import { GameService } from 'src/app/media/services/game.service';
import { MovieService } from 'src/app/media/services/movie.service';
import { SeriesService } from 'src/app/media/services/series.service';
import { StatisticService } from '../services/statistic.service';
import { StatisticPage } from './statistic.page';

function pageOf<T>(items: T[]): PaginateResult<T> {
  const page = new PaginateResult<T>();
  page.data = items;
  return page;
}

describe('StatisticPage', () => {
  let fixture: ComponentFixture<StatisticPage>;
  let component: StatisticPage;
  let gameService: SpyObj<GameService>;
  let animeService: SpyObj<AnimeService>;
  let movieService: SpyObj<MovieService>;
  let seriesService: SpyObj<SeriesService>;
  let statisticService: SpyObj<StatisticService>;

  beforeEach(async () => {
    gameService = createSpyObj<GameService>(['getAll']);
    animeService = createSpyObj<AnimeService>(['getAll']);
    movieService = createSpyObj<MovieService>(['getAll']);
    seriesService = createSpyObj<SeriesService>(['getAll']);
    statisticService = createSpyObj<StatisticService>(['getPsnTrophyTotals']);

    gameService.getAll.mockReturnValue(of(pageOf([])));
    animeService.getAll.mockReturnValue(of(pageOf([])));
    movieService.getAll.mockReturnValue(of(pageOf([])));
    seriesService.getAll.mockReturnValue(of(pageOf([])));
    statisticService.getPsnTrophyTotals.mockReturnValue(of({
      bronze: 0, silver: 0, gold: 0, platinum: 0, total: 0,
    }));

    TestBed.configureTestingModule({
      imports: [StatisticPage],
      providers: [
        provideIonicAngular(),
        { provide: GameService, useValue: gameService },
        { provide: AnimeService, useValue: animeService },
        { provide: MovieService, useValue: movieService },
        { provide: SeriesService, useValue: seriesService },
        { provide: StatisticService, useValue: statisticService },
      ],
    });
    await TestBed.compileComponents();

    fixture = TestBed.createComponent(StatisticPage);
    component = fixture.componentInstance;
  });

  it('keeps the previous snapshot if a later page fails', () => {
    TestBed.inject(RequestCache).openScope('test');
    const first = pageOf([{ id: 1, name: 'First' } as never]);
    first.totalPages = 2;
    const last = pageOf([{ id: 101, name: 'Last' } as never]);
    last.pageIndex = last.totalPages = 2;
    gameService.getAll.mockReturnValueOnce(of(first)).mockReturnValueOnce(of(last));
    component.loadStatistic();
    expect(gameService.getAll.mock.calls[1][0]?.Paging.PageIndex).toBe(2);
    expect(component.releasePlanGames.map(game => game.id)).toEqual([1, 101]);
    gameService.getAll.mockReturnValueOnce(of(first)).mockReturnValueOnce(throwError(() => new Error('offline')));
    component.loadStatistic(new CustomEvent('refresh'));
    component.loadStatistic();
    expect(component.releasePlanGames.map(game => game.id)).toEqual([1, 101]);
  });

  it('counts completed games consistently in Status Mix and the completion metric', () => {
    const games = [GameStatus.StoryComplete, GameStatus.Completed, GameStatus.MainGame].map(status => {
      const game = new Game('Example ' + status);
      game.id = status;
      game.myGames = new MyGame(game.id);
      game.myGames.status = status;
      return game;
    });
    gameService.getAll.mockReturnValue(of(pageOf(games)));

    fixture.detectChanges();

    const completed = component.statusSlices.find(slice => slice.label === 'Completed');
    expect(completed).toMatchObject({ count: 1, percent: 33 });
    expect(component.metrics.find(metric => metric.label === 'Complete')).toMatchObject({
      value: '33%',
      detail: '1/3 finished',
    });
    expect(component.statusSlices.map(slice => slice.label)).toEqual(['Main game', 'Story complete', 'Completed']);
  });

  it('counts a completed movie and excludes a dropped movie from completion', () => {
    const movies = [WatchStatus.Completed, WatchStatus.Dropped].map(status => {
      const movie = new Movie();
      movie.id = status;
      movie.myMovies = new MyMovie(movie.id);
      movie.myMovies.status = status;
      return movie;
    });
    movieService.getAll.mockReturnValue(of(pageOf(movies)));

    fixture.detectChanges();

    expect(component.statusSlices).toEqual([
      { label: 'Completed', count: 1, percent: 50 },
      { label: 'Dropped', count: 1, percent: 50 },
    ]);
    expect(component.metrics.find(metric => metric.label === 'Complete')).toMatchObject({
      value: '50%',
      detail: '1/2 finished',
    });
  });

  it('builds backlog health from owned media', async () => {
    gameService.getAll.mockReturnValue(of(pageOf([
      {
        id: 1,
        name: 'Long RPG',
        playtime: 100,
        myGames: { status: 1, timeSpend: 10, myGameInfo: { trackedHours: 0 } },
      } as never,
      {
        id: 2,
        name: 'Finished Game',
        playtime: 20,
        myGames: { status: 4, timeSpend: 20, myGameInfo: { trackedHours: 0 } },
      } as never,
    ])));

    fixture.detectChanges();
    await flushMicrotasks();

    expect(component.releasePlanGames.length).toBe(2);
    expect(component.ownedItems.length).toBe(2);
    expect(component.backlogItems.length).toBe(1);
    expect(component.longCommitments[0].name).toBe('Long RPG');
    expect(component.healthScore).toBeGreaterThan(0);
  });

  it('switches between charts and 3D galaxy view modes', () => {
    fixture.detectChanges();
    expect(component.viewMode).toBe('charts');

    component.setViewMode('galaxy');
    expect(component.viewMode).toBe('galaxy');

    component.setViewMode('charts');
    expect(component.viewMode).toBe('charts');
  });
});
