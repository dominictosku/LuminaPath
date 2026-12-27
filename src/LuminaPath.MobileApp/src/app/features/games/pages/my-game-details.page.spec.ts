import { SessionScope } from 'src/app/core/auth/services/session-scope.service';
import { SpyObj, createSpyObj } from 'src/app/testing/vitest-helpers';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Location } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular/standalone';
import { of, Subject, throwError } from 'rxjs';
import { RequestCache } from 'src/app/shared/services/request-cache.service';

import { MyGameDetailsPage } from './my-game-details.page';
import { GameService } from 'src/app/features/games/services/game.service';
import { QuestBoardService } from 'src/app/features/quests/services/quest-board.service';
import { Game, MyGame } from 'src/app/features/games/models/games.model';
import { GamingSessionService } from 'src/app/features/planning/services/gaming-session.service';
import { MyGameService } from 'src/app/features/games/services/my-game.service';

function makeGame(overrides: Partial<Game> = {}): Game {
  return Object.assign(new Game(), overrides);
}

function makeMyGame(id: number, gameId: number): MyGame {
  return Object.assign(new MyGame(gameId), { id });
}

describe('MyGameDetailsPage', () => {
  let fixture: ComponentFixture<MyGameDetailsPage>;
  let component: MyGameDetailsPage;

  let gameService: SpyObj<GameService>;
  let questBoardService: SpyObj<QuestBoardService>;
  let sessionService: SpyObj<GamingSessionService>;
  let myGameService: SpyObj<MyGameService>;
  let router: SpyObj<Router>;
  let location: SpyObj<Location>;

  function configure(gameId: string | null, gameOverride?: Game) {
    gameService = createSpyObj<GameService>(['get', 'getNews']);
    // Sub-components inject these services; the spies just need to exist
    // so the children don't blow up if they happen to render in a test.
    questBoardService = createSpyObj<QuestBoardService>([
      'createQuest',
      'updateQuest',
      'deleteQuest',
      'getQuestsForGame',
    ]);
    sessionService = createSpyObj<GamingSessionService>([
      'forecast',
      'list',
      'create',
      'update',
      'remove',
    ]);
    myGameService = createSpyObj<MyGameService>([
      'addToLibrary',
      'updateLibraryEntry',
      'getAchievements',
      'delete',
    ]);
    router = createSpyObj<Router>(['navigate', 'navigateByUrl']);
    location = createSpyObj<Location>(['back']);

    if (gameOverride) {
      gameService.get.mockReturnValue(of(gameOverride));
    }
    gameService.getNews.mockReturnValue(of([]));
    questBoardService.getQuestsForGame.mockResolvedValue([]);
    sessionService.forecast.mockReturnValue(of(null as any));
    sessionService.list.mockReturnValue(of([]));
    sessionService.create.mockReturnValue(of({
      id: 99,
      myGameId: 7,
      gameName: 'Hades',
      scheduledAt: '2026-05-26T10:00:00.000Z',
      durationMinutes: 75,
      completed: true,
      completedAt: '2026-05-26T11:15:00.000Z',
      notes: 'Boss run',
      createdAt: '2026-05-26T11:15:00.000Z',
    }));
    myGameService.updateLibraryEntry.mockReturnValue(of(new MyGame(1)));
    myGameService.getAchievements.mockReturnValue(of([]));

    TestBed.configureTestingModule({
      imports: [MyGameDetailsPage],
      providers: [
        provideIonicAngular(),
        { provide: GameService, useValue: gameService },
        { provide: QuestBoardService, useValue: questBoardService },
        { provide: GamingSessionService, useValue: sessionService },
        { provide: MyGameService, useValue: myGameService },
        { provide: Router, useValue: router },
        { provide: Location, useValue: location },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap(gameId == null ? {} : { gameId })),
            snapshot: { paramMap: convertToParamMap(gameId == null ? {} : { gameId }) },
          },
        },
      ],
    });

    TestBed.inject(SessionScope).open('account-a', false);
    fixture = TestBed.createComponent(MyGameDetailsPage);
    component = fixture.componentInstance;
  }

  afterEach(() => {
    fixture?.destroy();
    window.localStorage.clear();
  });

  async function initialize(): Promise<void> {
    component.ngOnInit();
    await new Promise<void>((resolve) => setTimeout(resolve));
  }

  it('shows an error when the route param is invalid', async () => {
    configure(null);
    await initialize();
    expect(component.errorMessage).toBe('Game not found.');
    expect(gameService.get).not.toHaveBeenCalled();
  });

  it('loads the game and side data when the user owns it', async () => {
    const myGame = makeMyGame(7, 42);
    const game = makeGame({ id: 42, name: 'Hades', myGames: myGame });
    configure('42', game);

    await initialize();

    expect(gameService.get).toHaveBeenCalledWith(42);
    expect(myGameService.getAchievements).toHaveBeenCalledWith(7);
    expect(component.game?.name).toBe('Hades');
    expect(component.isInLibrary).toBe(true);
    expect(component.errorMessage).toBe('');
  });

  it('drops a cached title on a confirmed 404 while keeping it for offline reads', async () => {
    configure('42');
    const cache = TestBed.inject(RequestCache);
    cache.openScope('account-a');
    cache.set('media:games:42', makeGame({ id: 42, name: 'Star Trail' }));
    gameService.get.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 0 })))
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 404 })));
    const params = TestBed.inject(ActivatedRoute);
    const routeChanges = new Subject<ReturnType<typeof convertToParamMap>>();
    Object.assign(params, { paramMap: routeChanges.asObservable() });
    component.ngOnInit();
    routeChanges.next(convertToParamMap({ gameId: '42' }));
    await Promise.resolve();
    expect(component.game?.name).toBe('Star Trail');
    routeChanges.next(convertToParamMap({ gameId: '42' }));
    await Promise.resolve();
    expect(component.game).toBeNull();
    expect(component.errorMessage).toContain('no longer in the catalog');
    expect(cache.get('media:games:42')).toBeUndefined();
  });

  it('shows game details while trophy and forecast requests are still pending', async () => {
    configure('42', makeGame({ id: 42, name: 'Hades', myGames: makeMyGame(7, 42) }));
    const trophies = new Subject<never[]>();
    myGameService.getAchievements.mockReturnValue(trophies);
    await initialize();
    expect(component.game?.name).toBe('Hades');
    expect(component.isLoading).toBe(false);
    expect(component.isAchievementsLoading).toBe(true);
    trophies.next([]);
    trophies.complete();
  });

  it('loads earned trophies when the user owns the game', async () => {
    const myGame = makeMyGame(7, 42);
    const game = makeGame({ id: 42, name: 'Astro Bot', myGames: myGame });
    configure('42', game);
    myGameService.getAchievements.mockReturnValue(of([
      {
        id: 9,
        gameAchievementId: 3,
        provider: 2,
        providerName: 'PlayStation',
        sourceAchievementId: 'default:1',
        title: 'First jump',
        description: 'Jump once',
        iconUrl: 'https://example.test/trophy.png',
        isHidden: false,
        trophyType: 'bronze',
        unlockedAt: '2026-05-10T00:00:00.000Z',
        syncedAt: '2026-05-11T00:00:00.000Z',
      },
    ]));

    await initialize();

    expect(component.achievements.length).toBe(1);
    expect(component.achievements[0].title).toBe('First jump');
    // Display labels (summary, trophy type) live on GameTrophiesComponent —
    // covered by its own spec.
  });

  it('smoke-checks the details tab state without a backend', () => {
    const myGame = makeMyGame(7, 42);
    const game = makeGame({ id: 42, name: 'Hades', description: 'Escape the underworld', myGames: myGame });
    configure('42', game);

    component.game = game;
    component.isLoading = false;
    component.setDetailTab('overview');

    expect(component.game.name).toBe('Hades');
    expect(component.selectedTab).toBe('overview');
    expect(component.isLoading).toBe(false);
  });

  it('switches to the progress tab without fetching news from the parent', () => {
    configure('42', makeGame({ id: 42, name: 'Hades', myGames: makeMyGame(7, 42) }));

    component.setDetailTab('progress');

    expect(component.selectedTab).toBe('progress');
    // The parent no longer touches the news service; that's the GameNewsComponent's job.
    expect(gameService.getNews).not.toHaveBeenCalled();
  });

  it('opens the sessions tab from game detail actions', () => {
    configure('42', makeGame({ id: 42, name: 'Hades', myGames: makeMyGame(7, 42) }));

    component.openSessionsTab();

    expect(component.selectedTab).toBe('sessions');
  });

  it('does not query achievements when the game is not yet in the library', async () => {
    const game = makeGame({ id: 42, name: 'Hades', myGames: null });
    configure('42', game);

    await initialize();

    expect(myGameService.getAchievements).not.toHaveBeenCalled();
    expect(component.isInLibrary).toBe(false);
    expect(component.achievements).toEqual([]);
  });

  it('onNotesSave persists the new note via updateLibraryEntry', async () => {
    const myGame = Object.assign(makeMyGame(7, 42), {
      status: 2,
      personalNotes: 'old note',
    });
    const game = makeGame({ id: 42, name: 'Hades', myGames: myGame });
    configure('42', game);

    await initialize();
    await component.onNotesSave('# Build\n- Shield run');

    expect(myGameService.updateLibraryEntry).toHaveBeenCalledWith(7, 42, expect.objectContaining({
      status: 2,
      personalNotes: '# Build\n- Shield run',
    }));
    expect(component.isSavingNotes).toBe(false);
  });

  it('logs a live session and adds the elapsed time to playtime', async () => {
    const myGame = Object.assign(makeMyGame(7, 42), {
      status: 1,
      timeSpend: 2.5,
    });
    const game = makeGame({ id: 42, name: 'Hades', myGames: myGame });
    configure('42', game);

    await initialize();
    component.liveSession.start(new Date('2026-05-26T10:00:00.000Z'));
    component.liveSession.notes = 'Boss run';
    await component.liveSession.stop(new Date('2026-05-26T11:15:00.000Z'));

    expect(sessionService.create).toHaveBeenCalledWith(expect.objectContaining({
      myGameId: 7,
      durationMinutes: 75,
      completed: true,
      notes: 'Boss run',
    }));
    expect(myGameService.updateLibraryEntry).toHaveBeenCalledWith(7, 42, expect.objectContaining({
      status: 2,
      timeSpend: 3.75,
    }));
    expect(component.liveSession.active).toBe(false);
    expect(component.liveSession.message).toBe('Logged 1:15:00.');
  });

  it('keeps a running timer through a cold modal open until the library entry arrives', async () => {
    const key = 'luminapath.liveSession.games.v2:account-a:42';
    localStorage.setItem(key, JSON.stringify({ startedAt: new Date().toISOString(), myGameId: 7, notes: 'In progress' }));
    configure(null);
    const pending = new Subject<Game>();
    gameService.get.mockReturnValue(pending);
    component.isModal = true;
    component.gameId = 42;
    component.ngOnInit();
    expect(localStorage.getItem(key)).toContain('In progress');
    pending.next(makeGame({ id: 42, myGames: makeMyGame(7, 42) }));
    await Promise.resolve();
    expect(component.liveSession.active).toBe(true);
    expect(component.liveSession.notes).toBe('In progress');
  });

  it('restores an active live session for the current library entry', async () => {
    const game = makeGame({ id: 42, name: 'Hades', myGames: makeMyGame(7, 42) });
    window.localStorage.setItem('luminapath.liveSession.games.v2:account-a:42', JSON.stringify({
      startedAt: '2026-05-26T10:00:00.000Z',
      myGameId: 7,
      notes: 'Paused at Elysium',
    }));
    configure('42', game);
    component.liveSession.message = 'Logged 1:15:00.';

    await initialize();

    expect(component.liveSession.active).toBe(true);
    expect(component.liveSession.notes).toBe('Paused at Elysium');
    expect(component.liveSession.message).toBe('');
  });

  it('goBack navigates to the library', () => {
    configure('1', makeGame({ id: 1, name: 'X' }));
    component.goBack();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/library');
  });
});
