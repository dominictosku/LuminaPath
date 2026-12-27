import { LibraryQueryService } from 'src/app/features/library/services/library-query.service';
import { SpyObj, createSpyObj, flushMicrotasks } from 'src/app/testing/vitest-helpers';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideIonicAngular } from '@ionic/angular/standalone';
import { RequestCache } from 'src/app/shared/services/request-cache.service';
import { of, throwError } from 'rxjs';

import { PaginateResult } from 'src/app/core/entities/paginated-result';
import { AnimeService } from '../../anime/services/anime.service';
import { GameService } from '../../games/services/game.service';
import { MovieService } from '../../movies/services/movie.service';
import { SeriesService } from '../../series/services/series.service';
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
        { provide: LibraryQueryService, useValue: { summary: () => of(null) } },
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
