import { SpyObj, createSpyObj } from 'src/app/testing/vitest-helpers';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { PaginateResult } from 'src/app/core/entities/paginated-result';
import { Game } from 'src/app/features/games/models/games.model';
import { GameService } from 'src/app/features/games/services/game.service';
import { GamingSessionService } from 'src/app/features/planning/services/gaming-session.service';
import { SessionScope } from 'src/app/core/auth/services/session-scope.service';
import { NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  let service: NotificationsService;
  let gameService: SpyObj<GameService>;
  let sessionService: SpyObj<GamingSessionService>;

  beforeEach(() => {
    window.localStorage.clear();
    gameService = createSpyObj<GameService>(['getAll']);
    sessionService = createSpyObj<GamingSessionService>(['list']);

    gameService.getAll.mockReturnValue(of({ data: [] } as unknown as PaginateResult<Game>));
    sessionService.list.mockReturnValue(of([]));

    TestBed.configureTestingModule({
      providers: [
        NotificationsService,
        { provide: GameService, useValue: gameService },
        { provide: GamingSessionService, useValue: sessionService },
      ],
    });
    TestBed.inject(SessionScope).open('test-user', false);
    service = TestBed.inject(NotificationsService);
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('caches active notifications within TTL and refreshes when forced', () => {
    service.load().subscribe();
    service.load().subscribe();

    expect(gameService.getAll).toHaveBeenCalledTimes(1);
    expect(sessionService.list).toHaveBeenCalledTimes(1);

    service.load(true).subscribe();
    expect(gameService.getAll).toHaveBeenCalledTimes(2);
    expect(sessionService.list).toHaveBeenCalledTimes(2);
  });

  it('invalidates cached notifications on demand', () => {
    service.load().subscribe();
    service.invalidate();
    service.load().subscribe();

    expect(gameService.getAll).toHaveBeenCalledTimes(2);
  });

  it('keeps history and preferences in their original scope when the account changes', () => {
    const scope = TestBed.inject(SessionScope);
    service.setCategoryEnabled('quests', false);
    sessionService.list.mockReturnValueOnce(of([{
      id: 1, gameName: 'Private session', scheduledAt: new Date().toISOString(), durationMinutes: 30,
    } as never]));
    service.load().subscribe();

    scope.open('another-user', false);
    service.loadFeed().subscribe((items) => expect(items).toEqual([]));
    expect(service.preferences().find((item) => item.id === 'quests')?.enabled).toBe(true);

    scope.open('test-user', false);
    service.loadFeed().subscribe((items) => expect(items[0]?.title).toContain('Private session'));
    expect(service.preferences().find((item) => item.id === 'quests')?.enabled).toBe(false);
  });
});
