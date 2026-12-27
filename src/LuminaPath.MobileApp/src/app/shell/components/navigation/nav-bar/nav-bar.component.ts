import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, effect, inject, signal } from '@angular/core';
import { IonIcon, IonHeader, NavController } from '@ionic/angular/standalone';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SessionScope } from 'src/app/core/auth/services/session-scope.service';
import { AuthService } from 'src/app/core/auth/services/auth.service';
import { NavigationEnd, Router, RouterLink } from '@angular/router';

import { Subscription, catchError, filter, finalize, of } from 'rxjs';
import { NotificationItem, NotificationsService } from 'src/app/features/notifications/services/notifications.service';
import { shouldHideAppNavigation } from 'src/app/shared/utils/app-shell-navigation';
import { MediaMode, MediaModeOption, MediaModeService } from 'src/app/shared/services/media-mode.service';
import { GlobalSearchService } from 'src/app/shared/services/global-search.service';
import { LiveGameSession, LiveSessionTrackerService } from 'src/app/shared/services/live-session-tracker.service';

@Component({
    selector: 'app-nav-bar',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './nav-bar.component.html',
    styleUrls: ['./nav-bar.component.scss'],
    imports: [RouterLink, IonIcon, IonHeader]
})
export class NavBarComponent implements OnInit, OnDestroy {
  private authService = inject(AuthService);
  private navigation = inject(NavController);
  router = inject(Router);
  private notificationsService = inject(NotificationsService);
  private mediaModeService = inject(MediaModeService);
  private globalSearch = inject(GlobalSearchService);
  private liveSessionTracker = inject(LiveSessionTrackerService);
  private cdr = inject(ChangeDetectorRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  isLoggingOut = false;
  openMenu: 'media' | 'liveSessions' | 'notifications' | 'apps' | 'profile' | null = null;
  notifications: NotificationItem[] = [];
  notificationsLoading = false;
  notificationsFailed = false;
  mediaMode: MediaModeOption;
  readonly mediaModes: MediaModeOption[];
  readonly liveSessions = this.liveSessionTracker.sessions;
  readonly offline = this.authService.offline;
  private readonly liveSessionNow = signal(Date.now());

  private routerSub?: Subscription;
  private notificationsSub?: Subscription;
  private liveSessionTimerId: number | null = null;

  constructor() {
    inject(SessionScope).changed$.pipe(takeUntilDestroyed()).subscribe(() => {
      this.notificationsSub?.unsubscribe();
      this.notifications = [];
      this.notificationsLoading = false;
      this.notificationsFailed = false;
      this.closeMenus();
      this.cdr.markForCheck();
    });
    this.mediaMode = this.mediaModeService.mode();
    this.mediaModes = this.mediaModeService.options;
    effect(() => {
      this.mediaMode = this.mediaModeService.mode();
      this.cdr.markForCheck();
    });
    effect(() => {
      const hasLiveSessions = this.liveSessions().length > 0;
      if (hasLiveSessions) {
        this.startLiveSessionTimer();
      } else {
        this.stopLiveSessionTimer();
      }
    });
  }

  ngOnInit() {
    this.refreshNotifications();
    this.routerSub = this.router.events
      .pipe(filter((event) => event instanceof NavigationEnd))
      .subscribe(() => {
        this.closeMenus();
        this.refreshNotifications();
        this.cdr.markForCheck();
      });
  }

  ngOnDestroy() {
    this.routerSub?.unsubscribe();
    this.notificationsSub?.unsubscribe();
    this.stopLiveSessionTimer();
  }

  private startLiveSessionTimer() {
    if (this.liveSessionTimerId !== null) {
      return;
    }
    this.liveSessionNow.set(Date.now());
    this.liveSessionTimerId = window.setInterval(() => {
      this.liveSessionNow.set(Date.now());
    }, 30000);
  }

  private stopLiveSessionTimer() {
    if (this.liveSessionTimerId !== null) {
      window.clearInterval(this.liveSessionTimerId);
      this.liveSessionTimerId = null;
    }
  }

  get showShellNavigation() {
    return this.authService.isAuthenticated() && !shouldHideAppNavigation(this.router.url);
  }

  isActive(path: string): boolean {
    const current = this.router.url.split(/[?#]/)[0];
    return current === path || current.startsWith(`${path}/`);
  }

  toggleMenu(menu: 'media' | 'liveSessions' | 'notifications' | 'apps' | 'profile') {
    const next = this.openMenu === menu ? null : menu;
    this.openMenu = next;
    if (next === 'notifications') {
      this.refreshNotifications(true);
    }
  }

  closeMenus() {
    this.openMenu = null;
  }

  @HostListener('document:keydown.escape')
  dismissMenu(): void {
    if (this.openMenu) {
      this.host.nativeElement.querySelector<HTMLButtonElement>('button[aria-expanded="true"]')?.focus();
      this.closeMenus();
    }
  }

  openSearch(): void {
    this.closeMenus();
    this.globalSearch.open();
  }

  selectMediaMode(mode: MediaMode) {
    this.mediaModeService.select(mode);
    this.closeMenus();
    if (this.router.url.startsWith('/library/')) {
      void this.router.navigate(['/library']);
    }
  }

  logout() {
    if (this.isLoggingOut) {
      return;
    }

    this.isLoggingOut = true;
    this.closeMenus();
    this.authService.logout()
      .pipe(catchError(() => of(undefined)), finalize(() => {
        this.isLoggingOut = false;
        this.cdr.markForCheck();
      }))
      .subscribe(() => void this.navigation.navigateRoot(['/auth/login'], { replaceUrl: true }));
  }

  trackByNotification(_: number, item: NotificationItem): string {
    return item.id;
  }

  trackByLiveSession(_: number, item: LiveGameSession): number {
    return item.gameId;
  }

  liveSessionTitle(session: LiveGameSession): string {
    return session.gameName ?? 'Running session';
  }

  liveSessionDurationLabel(session: LiveGameSession): string {
    return formatLiveDuration(this.liveSessionTracker.durationSeconds(session, this.liveSessionNow()));
  }

  liveSessionStartedLabel(session: LiveGameSession): string {
    const started = new Date(session.startedAt);
    if (Number.isNaN(started.getTime())) {
      return 'Running now';
    }

    return `Started ${started.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }

  private refreshNotifications(forceRefresh = false) {
    if (!this.showShellNavigation) {
      this.notifications = [];
      return;
    }

    this.notificationsLoading = true;
    this.notificationsFailed = false;
    this.notificationsSub?.unsubscribe();
    this.notificationsSub = this.notificationsService.load(forceRefresh).subscribe({
      next: (items) => {
        this.notifications = items;
        this.notificationsLoading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.notificationsFailed = true;
        this.notificationsLoading = false;
        this.cdr.markForCheck();
      },
    });
  }
}

function formatLiveDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  }

  return `${minutes}m`;
}
