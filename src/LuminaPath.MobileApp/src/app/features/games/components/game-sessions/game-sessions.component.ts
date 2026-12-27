import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnChanges, SimpleChanges, inject, input, output } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import {
  IonBadge,
  IonButton,
  IonIcon,
  IonProgressBar,
  IonSegment,
  IonSegmentButton,
  IonSpinner,
} from '@ionic/angular/standalone';
import { firstValueFrom } from 'rxjs';

import { EmptyStateComponent } from 'src/app/shared/components/empty-state/empty-state.component';
import { DayBucket, PlanningCalendarService } from 'src/app/features/planning/services/planning-calendar.service';
import { combineDateTime } from 'src/app/features/planning/schedule/domain/weekly-schedule.drafts';
import { GameForecast, GamingSession, GamingSessionService } from 'src/app/features/planning/services/gaming-session.service';
import {
  forecastHours,
  forecastProgress as forecastProgressValue,
  forecastSummary as forecastSummaryText,
} from '../../domain/forecast.helpers';

type SessionRange = 'upcoming' | 'past' | 'all';

type DraftSession = {
  scheduledDate: string;
  scheduledTime: string;
  durationMinutes: number;
  notes: string;
};

@Component({
  selector: 'app-game-sessions',
  templateUrl: './game-sessions.component.html',
  styleUrls: ['./game-sessions.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    IonBadge,
    IonButton,
    IonIcon,
    IonProgressBar,
    IonSegment,
    IonSegmentButton,
    IonSpinner,
    EmptyStateComponent,
  ],
})
export class GameSessionsComponent implements OnChanges {
  private readonly sessionService = inject(GamingSessionService);
  private readonly planningCalendar = inject(PlanningCalendarService);
  private readonly cdr = inject(ChangeDetectorRef);

  readonly myGameId = input<number | null>(null);
  readonly isInLibrary = input<boolean>(false);
  readonly gameName = input<string | null>(null);
  readonly forecast = input<GameForecast | null>(null);
  readonly sessionsChanged = output<void>();

  isLoading = false;
  isSaving = false;
  loadFailed = false;
  confirmingDelete: number | null = null;
  private revision = 0;
  errorMessage = '';
  sessionRange: SessionRange = 'upcoming';
  sessions: GamingSession[] = [];
  buckets: DayBucket[] = [];
  draft: DraftSession = this.emptyDraft();

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['myGameId']) {
      this.draft = this.emptyDraft();
      void this.refresh();
    }
  }

  async refresh(): Promise<void> {
    const revision = ++this.revision;
    const id = this.myGameId();
    this.confirmingDelete = null;
    this.loadFailed = false;
    this.errorMessage = '';
    if (id == null) {
      this.isLoading = false;
      this.sessions = [];
      this.buckets = [];
      this.cdr.markForCheck();
      return;
    }

    this.isLoading = true;
    this.cdr.markForCheck();
    try {
      const sessions = await firstValueFrom(
        this.sessionService.list({
          myGameId: id,
          ...this.sessionWindow(),
        }),
      );
      if (revision !== this.revision) return;
      this.sessions = sessions;
      this.rebuildBuckets();
    } catch {
      if (revision !== this.revision) return;
      this.loadFailed = true;
      this.sessions = [];
      this.buckets = [];
    } finally {
      if (revision === this.revision) {
        this.isLoading = false;
        this.cdr.markForCheck();
      }
    }
  }

  async addSession(): Promise<void> {
    if (this.isSaving) return;
    const id = this.myGameId();
    const scheduledAt = combineDateTime(this.draft.scheduledDate, this.draft.scheduledTime);

    if (id == null) {
      this.errorMessage = 'Add this game to your library before planning sessions.';
      return;
    }

    if (!scheduledAt || !Number.isInteger(this.draft.durationMinutes) || this.draft.durationMinutes <= 0) {
      this.errorMessage = 'Enter a valid date, time and a duration in whole minutes.';
      return;
    }

    this.isSaving = true;
    this.errorMessage = '';
    try {
      await firstValueFrom(
        this.sessionService.create({
          myGameId: id,
          scheduledAt: scheduledAt.toISOString(),
          durationMinutes: this.draft.durationMinutes,
          completed: false,
          notes: this.draft.notes.trim() || null,
        }),
      );
      if (id !== this.myGameId()) return;
      this.draft = this.emptyDraft();
      // A successful add should be visible even outside the selected range.
      const { from, to } = this.sessionWindow();
      if ((from && scheduledAt < from) || (to && scheduledAt >= to)) this.sessionRange = 'all';
      await this.refresh();
      this.sessionsChanged.emit();
    } catch (error) {
      if (id === this.myGameId()) this.errorMessage = this.errorTextFrom(error) ?? 'Session could not be saved.';
    } finally {
      this.isSaving = false;
      this.cdr.markForCheck();
    }
  }

  toggleComplete(session: GamingSession): Promise<void> {
    return this.changeSession(session, 'toggle');
  }

  removeSession(session: GamingSession): Promise<void> {
    return this.changeSession(session, 'remove');
  }

  private async changeSession(session: GamingSession, action: 'toggle' | 'remove'): Promise<void> {
    if (this.isSaving || session.myGameId !== this.myGameId()) return;
    this.isSaving = true;
    this.errorMessage = '';
    try {
      if (action === 'remove') {
        await firstValueFrom(this.sessionService.remove(session.id));
      } else {
        await firstValueFrom(this.sessionService.update(session.id, {
          id: session.id,
          myGameId: session.myGameId,
          scheduledAt: session.scheduledAt,
          durationMinutes: session.durationMinutes,
          completed: !session.completed,
          completedAt: session.completedAt,
          notes: session.notes,
        }));
      }
      if (session.myGameId !== this.myGameId()) return;
      await this.refresh();
      this.sessionsChanged.emit();
    } catch (error) {
      if (session.myGameId !== this.myGameId()) return;
      if (error instanceof HttpErrorResponse && error.status === 404) {
        await this.refresh();
        this.sessionsChanged.emit();
        this.errorMessage = 'This session is no longer on the schedule.';
      } else {
        this.errorMessage = action === 'remove' ? 'Could not delete session.' : 'Could not update session.';
      }
    } finally {
      this.isSaving = false;
      this.cdr.markForCheck();
    }
  }

  async setSessionRange(value: unknown): Promise<void> {
    const range = this.toSessionRange(value);
    if (this.sessionRange === range) {
      return;
    }

    this.sessionRange = range;
    await this.refresh();
  }

  sessionListTitle(): string {
    if (this.sessionRange === 'past') return 'Past sessions';
    if (this.sessionRange === 'all') return 'All sessions';
    return 'Upcoming sessions';
  }

  sessionEmptyTitle(): string {
    if (!this.isInLibrary()) return 'Sessions are locked';
    if (this.sessionRange === 'past') return 'No past sessions';
    if (this.sessionRange === 'all') return 'No sessions';
    return 'No sessions planned';
  }

  sessionEmptyMessage(): string {
    if (!this.isInLibrary()) return 'Add this game to your library before planning sessions.';
    if (this.sessionRange === 'past') return 'Older sessions for this game will show here.';
    if (this.sessionRange === 'all') return 'Add a session above to start building your schedule.';
    return 'Add a session above to start projecting completion.';
  }

  formatDuration(minutes: number): string {
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    if (hours === 0) return `${remainingMinutes}m`;
    return remainingMinutes === 0 ? `${hours}h` : `${hours}h ${remainingMinutes}m`;
  }

  formatTime(isoString: string): string {
    const date = new Date(isoString);
    return new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(date);
  }

  sessionTitle(session: GamingSession): string {
    return session.gameName ?? this.gameName() ?? 'Gaming session';
  }

  forecastProgress(): number {
    return forecastProgressValue(this.forecast());
  }

  forecastSummary(): string {
    return forecastSummaryText(this.forecast());
  }

  formatHours(value: number | null | undefined): string {
    return value == null ? '—' : forecastHours(value);
  }

  trackBySession(_: number, session: GamingSession): number {
    return session.id;
  }

  trackByBucket(_: number, bucket: DayBucket): string {
    return bucket.key;
  }

  private rebuildBuckets(): void {
    this.buckets = this.planningCalendar.groupSessionsByDay(this.sessions);
    if (this.sessionRange !== 'upcoming') {
      this.buckets = this.buckets
        .map((bucket) => ({ ...bucket, sessions: [...bucket.sessions].reverse() }))
        .reverse();
    }
  }

  private emptyDraft(): DraftSession {
    return {
      scheduledDate: this.planningCalendar.dateKey(this.planningCalendar.startOfToday()),
      scheduledTime: '20:00',
      durationMinutes: 90,
      notes: '',
    };
  }

  private sessionWindow(): { from?: Date; to?: Date } {
    const today = this.planningCalendar.startOfToday();
    if (this.sessionRange === 'past') {
      return { to: today };
    }

    if (this.sessionRange === 'all') {
      return {};
    }

    const future = new Date(today);
    future.setDate(today.getDate() + 60);
    return { from: today, to: future };
  }

  private toSessionRange(value: unknown): SessionRange {
    return value === 'past' || value === 'all' ? value : 'upcoming';
  }

  private errorTextFrom(error: unknown): string | null {
    const payload = (error as { error?: unknown })?.error;
    if (typeof payload === 'string') return payload;
    if (payload && typeof payload === 'object' && 'message' in payload) {
      return String((payload as { message: unknown }).message);
    }
    if (payload && typeof payload === 'object' && 'errorMessage' in payload) {
      const errorMessage = (payload as { errorMessage: unknown }).errorMessage;
      return Array.isArray(errorMessage) ? errorMessage.join(' ') : String(errorMessage);
    }
    return null;
  }
}
