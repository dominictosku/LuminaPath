import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonIcon, IonSegment, IonSegmentButton, IonSpinner } from '@ionic/angular/standalone';

import { hasRecurrence as hasCalendarRecurrence } from '../../../planning/domain/planning-calendar.helpers';
import type {
  CalendarMode,
  PlanningCalendarDay,
  TimelineEvent,
  TimelineEventKind,
} from '../../../planning/services/planning-calendar.service';
import type { QuestRecurrence } from '../../../quests/services/quest-board.service';

export type OverviewEventClick = {
  event: TimelineEvent;
  day: PlanningCalendarDay;
  clickEvent: MouseEvent;
};

@Component({
  selector: 'app-weekly-schedule-overview',
  templateUrl: './weekly-schedule-overview.component.html',
  styleUrls: ['./weekly-schedule-overview.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonIcon, IonSegment, IonSegmentButton, IonSpinner],
})
export class WeeklyScheduleOverviewComponent {
  readonly isLoading = input(false);
  readonly isOverviewLoading = input(false);
  readonly overviewTitle = input('');
  readonly overviewMode = input<CalendarMode>('week');
  readonly overviewDays = input<PlanningCalendarDay[]>([]);

  readonly shiftOverview = output<-1 | 1>();
  readonly overviewModeChange = output<CalendarMode>();
  readonly overviewToday = output<void>();
  readonly openPlannerDay = output<PlanningCalendarDay>();
  readonly openOverviewEvent = output<OverviewEventClick>();

  protected onOverviewModeChange(mode: CalendarMode): void {
    this.overviewModeChange.emit(mode);
  }

  protected onOverviewEventClick(event: TimelineEvent, day: PlanningCalendarDay, clickEvent: MouseEvent): void {
    this.openOverviewEvent.emit({ event, day, clickEvent });
  }

  protected hasRecurrence(recurrence: QuestRecurrence | null | undefined): boolean {
    return hasCalendarRecurrence(recurrence);
  }

  protected recurrenceLabel(recurrence: QuestRecurrence | null | undefined): string {
    return recurrence === 'daily'
      ? 'Daily'
      : recurrence === 'weekly'
        ? 'Weekly'
        : recurrence === 'monthly'
          ? 'Monthly'
          : 'No repeat';
  }

  protected overviewEventIcon(kind: TimelineEventKind): string {
    switch (kind) {
      case 'release':
        return 'rocket-outline';
      case 'quest':
        return 'flag-outline';
      case 'session':
      default:
        return 'time-outline';
    }
  }

  protected trackByOverviewDay(_: number, day: PlanningCalendarDay): string {
    return day.key;
  }

  protected trackByOverviewEvent(_: number, event: TimelineEvent): string {
    return event.id;
  }
}
