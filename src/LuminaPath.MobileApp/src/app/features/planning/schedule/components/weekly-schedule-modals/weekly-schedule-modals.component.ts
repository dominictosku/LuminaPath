import { ChangeDetectionStrategy, Component, input, linkedSignal, output } from '@angular/core';
import { ModalDirective } from 'src/app/shared/directives/modal.directive';
import { FormsModule } from '@angular/forms';
import { IonIcon, IonSegment, IonSegmentButton } from '@ionic/angular/standalone';
import {
  hasRecurrence as hasCalendarRecurrence,
  shiftForRecurrence,
} from '../../../domain/planning-calendar.helpers';
import type { Quest, QuestFolder, QuestRecurrence } from '../../../../quests/services/quest-board.service';
import {
  combineDateTime,
  clampedDuration,
  type LibraryGameOption,
  type QuestScheduleDraft,
  type SessionScheduleDraft,
} from '../../domain/weekly-schedule.drafts';
import { timeLabelFromMinutes, type WeekScheduleDay } from '../../domain/weekly-schedule.helpers';

export type SlotActionDraft = {
  day: WeekScheduleDay;
  minutes: number;
  game: LibraryGameOption | null;
  quest: Quest | null;
};

@Component({
  selector: 'app-weekly-schedule-modals',
  templateUrl: './weekly-schedule-modals.component.html',
  styleUrls: ['./weekly-schedule-modals.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonIcon, IonSegment, IonSegmentButton, ModalDirective],
})
export class WeeklyScheduleModalsComponent {
  readonly draft = input<QuestScheduleDraft | null>(null);
  readonly draftError = input('');
  readonly selectedQuest = input<Quest | null>(null);
  readonly sessionDraft = input<SessionScheduleDraft | null>(null);
  readonly sessionDraftError = input('');
  readonly slotActionDraft = input<SlotActionDraft | null>(null);
  readonly folderOptions = input<QuestFolder[]>([]);
  readonly gameOptions = input<LibraryGameOption[]>([]);
  readonly isSaving = input(false);
  protected readonly sessionDuration = clampedDuration;
  protected readonly confirmDelete = linkedSignal({
    source: () => this.draft() ?? this.sessionDraft(),
    computation: () => false,
  });

  readonly closeDraft = output<void>();
  readonly saveDraft = output<void>();
  readonly toggleDraftComplete = output<void>();
  readonly clearDraftSchedule = output<void>();
  readonly deleteDraftQuest = output<void>();

  readonly closeSessionDraft = output<void>();
  readonly saveSessionDraft = output<void>();
  readonly toggleSessionDraftComplete = output<void>();
  readonly deleteSessionDraft = output<void>();

  readonly closeSlotActions = output<void>();
  readonly planQuestFromSlot = output<void>();
  readonly createSessionFromSlot = output<void>();

  protected hasRecurrence(recurrence: QuestRecurrence | null | undefined): boolean {
    return hasCalendarRecurrence(recurrence);
  }

  protected canEditQuestSeries(draft: QuestScheduleDraft): boolean {
    if (draft.mode !== 'edit') {
      return false;
    }

    const quest = this.selectedQuest();
    return this.hasRecurrence(draft.recurrence)
      || this.hasRecurrence(quest?.seriesRecurrence)
      || Boolean(quest?.questSeriesId);
  }

  protected draftRecurrencePreview(draft: QuestScheduleDraft): string {
    if (!this.hasRecurrence(draft.recurrence)) {
      return '';
    }

    const start = combineDateTime(draft.scheduledDate, draft.startTime);
    const label = this.recurrenceLabel(draft.recurrence);
    if (!start) {
      return `${label} repeat`;
    }

    const next = shiftForRecurrence(start, draft.recurrence);
    const formatted = new Intl.DateTimeFormat('en', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(next);
    return `Next ${label.toLowerCase()} occurrence: ${formatted}`;
  }

  protected slotTimeLabel(minutes: number): string {
    return timeLabelFromMinutes(minutes);
  }

  protected trackByGame(_index: number, game: LibraryGameOption): number {
    return game.myGameId;
  }

  private recurrenceLabel(recurrence: QuestRecurrence): string {
    switch (recurrence) {
      case 'daily':
        return 'Daily';
      case 'weekly':
        return 'Weekly';
      case 'monthly':
        return 'Monthly';
      default:
        return 'None';
    }
  }
}
