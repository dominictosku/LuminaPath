import { LibraryQueryService } from 'src/app/features/library/services/library-query.service';
import { SpyObj, createSpyObj, flushMicrotasks } from 'src/app/testing/vitest-helpers';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideIonicAngular } from '@ionic/angular/standalone';
import { of, throwError } from 'rxjs';
import { Router, provideRouter } from '@angular/router';

import { LiveSessionTrackerService } from 'src/app/shared/services/live-session-tracker.service';
import { DashboardMediaItem } from '../models/dashboard.model';
import { HomePage } from './home.page';
import { GameService } from '../../games/services/game.service';
import { AnimeService } from '../../anime/services/anime.service';
import { MovieService } from '../../movies/services/movie.service';
import { SeriesService } from '../../series/services/series.service';
import { GamingSessionService } from '../../planning/services/gaming-session.service';
import { QuestBoardService } from '../../quests/services/quest-board.service';
import { PaginateResult } from 'src/app/core/entities/paginated-result';

function pageOf<T>(items: T[]): PaginateResult<T> {
  const page = new PaginateResult<T>();
  page.data = items;
  page.totalCount = items.length;
  return page;
}

function pageWithTotal<T>(items: T[], totalCount: number): PaginateResult<T> {
  const page = pageOf(items);
  page.totalCount = totalCount;
  return page;
}

describe('HomePage', () => {
  let component: HomePage;
  let fixture: ComponentFixture<HomePage>;
  let gameService: SpyObj<GameService>;
  let animeService: SpyObj<AnimeService>;
  let movieService: SpyObj<MovieService>;
  let seriesService: SpyObj<SeriesService>;
  let sessionService: SpyObj<GamingSessionService>;
  let questBoardService: SpyObj<QuestBoardService>;

  beforeEach(() => {
    gameService = createSpyObj<GameService>(['getAll']);
    animeService = createSpyObj<AnimeService>(['getAll']);
    movieService = createSpyObj<MovieService>(['getAll']);
    seriesService = createSpyObj<SeriesService>(['getAll']);
    sessionService = createSpyObj<GamingSessionService>(['list']);
    questBoardService = createSpyObj<QuestBoardService>(['getBoard']);

    gameService.getAll.mockReturnValue(of(pageOf([])));
    animeService.getAll.mockReturnValue(of(pageOf([])));
    movieService.getAll.mockReturnValue(of(pageOf([])));
    seriesService.getAll.mockReturnValue(of(pageOf([])));
    sessionService.list.mockReturnValue(of([]));
    questBoardService.getBoard.mockResolvedValue({
      xp: 0,
      currentStreakDays: 0,
      longestStreakDays: 0,
      quests: [],
      skills: [],
      achievements: [],
    });

    TestBed.configureTestingModule({
      imports: [HomePage],
      providers: [
        provideIonicAngular(),
        { provide: LibraryQueryService, useValue: { summary: () => of(null) } },
        provideRouter([]),
        { provide: GameService, useValue: gameService },
        { provide: AnimeService, useValue: animeService },
        { provide: MovieService, useValue: movieService },
        { provide: SeriesService, useValue: seriesService },
        { provide: GamingSessionService, useValue: sessionService },
        { provide: QuestBoardService, useValue: questBoardService },
      ],
    });

    fixture = TestBed.createComponent(HomePage);
    component = fixture.componentInstance;
  });

  it('starts one persistent session and preserves its start on repeated clicks', () => {
    const tracker = TestBed.inject(LiveSessionTrackerService);
    vi.spyOn(tracker, 'get')
      .mockReturnValueOnce(null)
      .mockReturnValueOnce({ gameId: 7 } as never)
      .mockReturnValueOnce({ gameId: 7 } as never);
    const start = vi.spyOn(tracker, 'start');
    component.games = [{ id: 7, name: 'Hades', myGames: { id: 70 } } as never];
    const item = { id: 7, kind: 'Game', name: 'Hades' } as DashboardMediaItem;
    component.startSession(item);
    component.startSession(item);
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ gameId: 7, myGameId: 70, gameName: 'Hades' }));
    expect(component.actionMessage).toContain('Session started');
  });

  it('opens tracking directly for the selected media kind', () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    component.updateProgress({ id: 12, kind: 'Series' } as DashboardMediaItem);
    expect(navigate).toHaveBeenCalledWith(['/library'], { queryParams: { mediaKind: 'series', editMediaId: 12 } });
  });

  it('should create' , async () => {
    fixture.detectChanges();
    await flushMicrotasks();
    expect(component).toBeTruthy();
  });

  it('builds focus and activity items from sessions, quests, releases, and library', async () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const release = new Date();
    release.setDate(release.getDate() + 8);

    gameService.getAll.mockReturnValue(of(pageOf([
      {
        id: 7,
        name: 'Hades',
        description: '',
        releaseDate: release,
        genre: 'Roguelike',
        platforms: 2,
        playtime: 50,
        parentGameId: null,
        parentGameName: null,
        dlcs: null,
        image: null,
        myGames: null,
      } as never,
    ])));
    sessionService.list.mockReturnValue(of([
      {
        id: 1,
        myGameId: 7,
        gameName: 'Hades',
        scheduledAt: tomorrow.toISOString(),
        durationMinutes: 90,
        completed: false,
        completedAt: null,
        notes: null,
        createdAt: new Date().toISOString(),
      },
    ]));
    questBoardService.getBoard.mockResolvedValue({
      xp: 0,
      currentStreakDays: 0,
      longestStreakDays: 0,
      quests: [
        {
          id: 2,
          title: 'Beat boss',
          type: 'main',
          priority: 'medium',
          recurrence: 'none',
          tags: [],
          completed: true,
          rewardXp: 10,
          sortOrder: 0,
          subtasks: [],
          gameName: 'Hades',
        },
      ],
      skills: [],
      achievements: [],
    });

    fixture.detectChanges();
    await flushMicrotasks();

    expect(component.focusItems.some((item) => item.title === 'Hades')).toBe(true);
    expect(component.activityItems.some((item) => item.title === 'Beat boss')).toBe(true);
  });

  it('uses server-side library totals instead of the first page length', async () => {
    gameService.getAll.mockReturnValue(of(pageWithTotal([
      {
        id: 1,
        name: 'Loaded Game',
        description: '',
        releaseDate: new Date(),
        genre: 'Action',
        platforms: 2,
        playtime: 10,
        parentGameId: null,
        parentGameName: null,
        dlcs: null,
        image: null,
        myGames: { status: 2, timeSpend: 1, myGameInfo: { trackedHours: 2 } },
      } as never,
    ], 123)));
    animeService.getAll.mockReturnValue(of(pageWithTotal([], 4)));
    movieService.getAll.mockReturnValue(of(pageWithTotal([], 3)));
    seriesService.getAll.mockReturnValue(of(pageWithTotal([], 2)));

    fixture.detectChanges();
    await flushMicrotasks();

    const gameFilter = gameService.getAll.mock.calls.find(([filter]) => filter?.MyMedia)?.[0];
    expect(gameFilter?.MyMedia).toBe(true);
    expect(gameFilter?.Paging.Count).toBe(100);
    expect(component.libraryTotal).toBe(132);
    expect(component.metrics.find((metric) => metric.label === 'Library')?.value).toBe('132');
  });

  it('loads a wider game catalog for the release plan', async () => {
    const ownedGame = {
      id: 1,
      name: 'Owned Game',
      description: '',
      releaseDate: new Date(),
      genre: 'Action',
      platforms: 2,
      playtime: 10,
      parentGameId: null,
      parentGameName: null,
      dlcs: null,
      image: null,
      myGames: { status: 2 },
    } as never;
    const catalogRelease = {
      id: 2,
      name: 'Catalog Release',
      description: '',
      releaseDate: new Date(),
      genre: 'RPG',
      platforms: 2,
      playtime: 30,
      parentGameId: null,
      parentGameName: null,
      dlcs: null,
      image: null,
      myGames: null,
    } as never;

    gameService.getAll
      .mockReturnValueOnce(of(pageOf([ownedGame])))
      .mockReturnValueOnce(of(pageOf([catalogRelease])));

    fixture.detectChanges();
    await flushMicrotasks();

    expect(component.games).toEqual([ownedGame]);
    expect(component.releasePlanGames).toEqual([catalogRelease]);
    const releasePlanFilter = gameService.getAll.mock.lastCall![0];
    expect(releasePlanFilter?.MyMedia).toBe(false);
    expect(releasePlanFilter?.Paging.Count).toBe(100);
  });

  it('keeps the dashboard loaded when the release-plan catalog fails', async () => {
    const ownedGame = {
      id: 3,
      name: 'Still Loaded',
      description: '',
      releaseDate: new Date(),
      genre: 'Action',
      platforms: 2,
      playtime: 10,
      parentGameId: null,
      parentGameName: null,
      dlcs: null,
      image: null,
      myGames: { status: 2 },
    } as never;

    gameService.getAll
      .mockReturnValueOnce(of(pageOf([ownedGame])))
      .mockReturnValueOnce(throwError(() => new Error('catalog offline')));

    fixture.detectChanges();
    await flushMicrotasks();

    expect(component.games).toEqual([ownedGame]);
    expect(component.releasePlanGames).toEqual([]);
    expect(component.errorMessage).toBe('');
    expect(component.partialError).toContain('release calendar');
  });

  it('does not cache an unavailable quest board as an empty one', async () => {
    questBoardService.getBoard.mockRejectedValueOnce(new Error('offline'));
    fixture.detectChanges();
    await flushMicrotasks();
    expect(component.focusItems[1].detail).toBe('Quest counts unavailable');
    component.loadDashboard();
    await flushMicrotasks();
    expect(questBoardService.getBoard).toHaveBeenCalledTimes(2);
    expect(component.partialError).toBe('');
    expect(component.focusItems[1].detail).toBe('0 open quests');
  });

  it('counts all active titles and leaves completed and dropped items out of remaining time', async () => {
    const games = Array.from({ length: 6 }, (_, id) => ({ id, name: 'Game ' + id, playtime: 5, myGames: { status: 2 } }));
    gameService.getAll.mockReturnValue(of(pageOf(games as never[])));
    movieService.getAll.mockReturnValue(of(pageOf([
      { id: 7, name: 'Completed', expectedWatchTimeMinutes: 180, myMovies: { status: 3 } },
      { id: 8, name: 'Dropped', myMovies: { status: 4 } },
    ] as never[])));
    fixture.detectChanges();
    await flushMicrotasks();
    expect(component.playingItems.length).toBe(4);
    expect(component.metrics[1].value).toBe('6');
    expect(component.metrics[3].value).toBe('30h');
  });
});
