import { SpyObj, createSpyObj } from 'src/app/testing/vitest-helpers';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IonicModule } from '@ionic/angular';
import { of } from 'rxjs';

import { SessionScope } from 'src/app/core/auth/services/session-scope.service';
import { NavBarComponent } from './nav-bar.component';
import { NotificationsService } from 'src/app/features/notifications/services/notifications.service';
import { LiveSessionTrackerService } from 'src/app/shared/services/live-session-tracker.service';

describe('NavBarComponent', () => {
  let component: NavBarComponent;
  let fixture: ComponentFixture<NavBarComponent>;
  let notificationsService: SpyObj<NotificationsService>;
  let liveSessionTracker: LiveSessionTrackerService;

  beforeEach(async () => {
    notificationsService = createSpyObj<NotificationsService>(['load']);
    notificationsService.load.mockReturnValue(of([]));

    await TestBed.configureTestingModule({
      imports: [NavBarComponent, IonicModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: NotificationsService, useValue: notificationsService },
      ],
    }).compileComponents();

    TestBed.inject(SessionScope).open('account-a', false);
    fixture = TestBed.createComponent(NavBarComponent);
    component = fixture.componentInstance;
    liveSessionTracker = TestBed.inject(LiveSessionTrackerService);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    window.localStorage.clear();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('shows running live sessions from local storage', () => {
    window.localStorage.setItem('luminapath.liveSession.games.v2:account-a:42', JSON.stringify({
      gameId: 42,
      myGameId: 7,
      gameName: 'Hades',
      startedAt: '2026-05-26T10:00:00.000Z',
      notes: '',
    }));

    liveSessionTracker.refresh();
    fixture.detectChanges();

    expect(component.liveSessions().length).toBe(1);
    TestBed.inject(SessionScope).open('account-b', false);
    expect(component.liveSessions()).toEqual([]);
  });
});
