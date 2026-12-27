import { SpyObj, createSpyObj, flushMicrotasks } from 'src/app/testing/vitest-helpers';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideIonicAngular } from '@ionic/angular/standalone';
import { of, Subject } from 'rxjs';

import { GameForecast, GamingSession, GamingSessionService } from 'src/app/features/planning/services/gaming-session.service';
import { GameSessionsComponent } from './game-sessions.component';

function makeSession(overrides: Partial<GamingSession> = {}): GamingSession {
  return {
    id: 1,
    myGameId: 7,
    gameName: 'Hades',
    scheduledAt: '2026-06-04T19:00:00.000Z',
    durationMinutes: 90,
    completed: false,
    completedAt: null,
    notes: null,
    createdAt: '2026-06-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeForecast(overrides: Partial<GameForecast> = {}): GameForecast {
  return {
    myGameId: 7,
    gameName: 'Hades',
    playtimeEstimateHours: 20,
    playedHours: 5,
    remainingHours: 15,
    scheduledHours: 6,
    upcomingSessionCount: 4,
    sessionsToCompletion: null,
    projectedCompletionDate: null,
    weeklyHours: 1.5,
    additionalHoursNeeded: 9,
    weeksAtCurrentPace: 6,
    ...overrides,
  };
}

describe('GameSessionsComponent', () => {
  let fixture: ComponentFixture<GameSessionsComponent>;
  let component: GameSessionsComponent;
  let sessionService: SpyObj<GamingSessionService>;

  function configure(sessions: GamingSession[] = []) {
    sessionService = createSpyObj<GamingSessionService>([
      'list',
      'create',
      'update',
      'remove',
      'forecast',
    ]);
    sessionService.list.mockReturnValue(of(sessions));
    sessionService.create.mockReturnValue(of(makeSession({ id: 99 })));
    sessionService.update.mockReturnValue(of(makeSession()));
    sessionService.remove.mockReturnValue(of(void 0));

    TestBed.configureTestingModule({
      imports: [GameSessionsComponent],
      providers: [
        provideIonicAngular(),
        { provide: GamingSessionService, useValue: sessionService },
      ],
    });

    fixture = TestBed.createComponent(GameSessionsComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('isInLibrary', true);
    fixture.componentRef.setInput('gameName', 'Hades');
  }

  it('loads sessions scoped to the current game library entry', async () => {
    const sessions = [
      makeSession({ id: 1, scheduledAt: '2026-06-04T18:00:00.000Z' }),
      makeSession({ id: 2, scheduledAt: '2026-06-04T20:00:00.000Z' }),
    ];
    configure(sessions);

    fixture.componentRef.setInput('myGameId', 7);
    fixture.detectChanges();
    await flushMicrotasks();

    expect(sessionService.list).toHaveBeenCalled();
    expect(sessionService.list.mock.lastCall![0]).toEqual(expect.objectContaining({ myGameId: 7 }));
    expect(component.sessions.length).toBe(2);
    expect(component.buckets.length).toBe(1);
  });

  it('adds a session for the current game without selecting a game', async () => {
    configure();
    fixture.componentRef.setInput('myGameId', 7);
    fixture.detectChanges();
    await flushMicrotasks();
    sessionService.list.mockClear();

    component.draft = {
      scheduledDate: '2026-06-04',
      scheduledTime: '19:30',
      durationMinutes: 90,
      notes: 'Boss',
    };

    component.addSession();
    await flushMicrotasks();

    expect(sessionService.create).toHaveBeenCalledTimes(1);
    const payload = sessionService.create.mock.lastCall![0];
    expect(payload.myGameId).toBe(7);
    expect(payload.durationMinutes).toBe(90);
    expect(payload.notes).toBe('Boss');
    expect(payload.scheduledAt).toBe(new Date(2026, 5, 4, 19, 30).toISOString());
    expect(sessionService.list).toHaveBeenCalledWith(expect.objectContaining({ myGameId: 7 }));
  });

  it('ignores a late range response and prevents duplicate adds outside the active range', async () => {
    configure();
    const delayed = new Subject<GamingSession[]>();
    sessionService.list.mockReturnValueOnce(delayed);
    fixture.componentRef.setInput('myGameId', 7);
    fixture.detectChanges();
    await component.setSessionRange('past');
    delayed.next([makeSession()]);
    await flushMicrotasks();
    expect(component.sessions).toEqual([]);

    const created = new Subject<GamingSession>();
    sessionService.create.mockReturnValueOnce(created);
    const save = component.addSession();
    await component.addSession();
    expect(sessionService.create).toHaveBeenCalledOnce();
    created.next(makeSession());
    await save;
    expect(component.sessionRange).toBe('all');
    expect(component.isSaving).toBe(false);
  });

  it('renders the planning-style forecast summary inside the sessions tab', async () => {
    configure();
    fixture.componentRef.setInput('myGameId', 7);
    fixture.componentRef.setInput('forecast', makeForecast({
      sessionsToCompletion: 4,
      projectedCompletionDate: '2026-06-25T22:00:00.000Z',
      weeksAtCurrentPace: null,
    }));

    fixture.detectChanges();
    await flushMicrotasks();

    expect(component.forecastSummary()).toContain('4 sessions');
    expect(component.formatHours(6)).toBe('6h');
    expect(fixture.nativeElement.textContent).toContain('Sessions ahead');
  });

  it('keeps game scope when switching to past and all sessions', async () => {
    configure([makeSession({ id: 1 })]);
    fixture.componentRef.setInput('myGameId', 7);
    fixture.detectChanges();
    await flushMicrotasks();
    sessionService.list.mockClear();

    component.setSessionRange('past');
    await flushMicrotasks();

    const pastOptions = sessionService.list.mock.lastCall![0] ?? {};
    expect(pastOptions.myGameId).toBe(7);
    expect(pastOptions.from).toBeUndefined();
    expect(pastOptions.to instanceof Date).toBe(true);

    component.setSessionRange('all');
    await flushMicrotasks();

    expect(sessionService.list.mock.lastCall![0]).toEqual({ myGameId: 7 });
  });

  it('toggles and removes sessions through the session service', async () => {
    const session = makeSession({ id: 5, completed: false });
    configure([session]);
    fixture.componentRef.setInput('myGameId', 7);
    fixture.detectChanges();
    await flushMicrotasks();

    component.toggleComplete(session);
    await flushMicrotasks();
    expect(sessionService.update).toHaveBeenCalledWith(5, expect.objectContaining({
      id: 5,
      myGameId: 7,
      completed: true,
    }));

    component.removeSession(session);
    await flushMicrotasks();
    expect(sessionService.remove).toHaveBeenCalledWith(5);
  });
});
