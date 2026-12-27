import { SpyObj, createSpyObj } from 'src/app/testing/vitest-helpers';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of, Subject, throwError } from 'rxjs';
import { LibraryQueryService } from '../../library/services/library-query.service';
import { GamingSessionService } from 'src/app/features/planning/services/gaming-session.service';
import { SessionScope } from 'src/app/core/auth/services/session-scope.service';
import { NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  let service: NotificationsService;
  let library: SpyObj<LibraryQueryService>;
  let sessionService: SpyObj<GamingSessionService>;

  beforeEach(() => {
    window.localStorage.clear();
    library = createSpyObj<LibraryQueryService>(['releaseAlerts']);
    sessionService = createSpyObj<GamingSessionService>(['list']);
    Object.assign(sessionService, { changed$: new Subject<void>() });

    library.releaseAlerts.mockReturnValue(of([]));
    sessionService.list.mockReturnValue(of([]));

    TestBed.configureTestingModule({
      providers: [
        NotificationsService,
        { provide: LibraryQueryService, useValue: library },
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

    expect(library.releaseAlerts).toHaveBeenCalledTimes(1);
    expect(sessionService.list).toHaveBeenCalledTimes(1);

    service.load(true).subscribe();
    expect(library.releaseAlerts).toHaveBeenCalledTimes(2);
    expect(sessionService.list).toHaveBeenCalledTimes(2);
  });

  it('uses the local day for release alerts and preserves recent and upcoming links', () => {
    library.releaseAlerts.mockImplementation(today => {
      expect(today.getHours()).toBe(0);
      return of([
        { id: 4, name: 'Yesterday', releaseDate: new Date(today.getTime() - 86400000).toISOString() },
        { id: 7, name: 'Today', releaseDate: today.toISOString() },
      ]);
    });
    service.load().subscribe(items => {
      expect(items.map(item => item.title)).toEqual(['Yesterday just released', 'Today is out today']);
      expect(items[0].link).toBe('/library/games/4');
    });
  });

  it('keeps usable reminders but never caches a failed check as all clear', async () => {
    const offline = throwError(() => new Error('offline'));
    library.releaseAlerts.mockReturnValueOnce(offline).mockReturnValueOnce(offline);
    sessionService.list.mockReturnValueOnce(offline).mockReturnValueOnce(of([{
      id: 2, gameName: 'Play', scheduledAt: new Date().toISOString(), durationMinutes: 30,
    } as never]));
    await expect(firstValueFrom(service.loadFeed())).rejects.toThrow('Unable to check notifications');
    expect(await firstValueFrom(service.load())).toHaveLength(1);
    expect(await firstValueFrom(service.load())).toEqual([]);
    expect(sessionService.list).toHaveBeenCalledTimes(3);
  });

  it('invalidates cached notifications on demand', () => {
    service.load().subscribe();
    service.invalidate();
    service.load().subscribe();

    expect(library.releaseAlerts).toHaveBeenCalledTimes(2);
  });

  it('links a reminder to the actual session and forgets it after a schedule change', () => {
    sessionService.list.mockReturnValueOnce(of([{
      id: 7, gameName: 'Play', scheduledAt: new Date().toISOString(), durationMinutes: 30,
    } as never]));
    service.load().subscribe(items => expect(items[0].queryParams?.['sessionId']).toBe(7));
    (sessionService.changed$ as Subject<void>).next();
    service.load().subscribe(items => expect(items).toEqual([]));
    expect(sessionService.list).toHaveBeenCalledTimes(2);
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
