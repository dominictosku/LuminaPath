import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonIcon } from '@ionic/angular/standalone';

import { hasRecurrence as hasCalendarRecurrence } from '../../../planning/domain/planning-calendar.helpers';
import type { Quest, QuestFolder, QuestRecurrence } from '../../../quests/services/quest-board.service';
import {
  folderColor as scheduleFolderColor,
  type WeeklyScheduleCalendarGroupId,
} from '../../domain/weekly-schedule.builder';
import type { LibraryGameOption } from '../../domain/weekly-schedule.drafts';
import { formatTimeRange } from '../../domain/weekly-schedule.helpers';
import type { SidebarQuestGroup } from '../../domain/weekly-schedule.view';

export type SidebarCalendarGroup = {
  id: WeeklyScheduleCalendarGroupId;
  label: string;
  count: number;
  color: string;
  icon: string;
};

export type SidebarQuestDragEvent = {
  event: DragEvent;
  quest: Quest;
};

export type SidebarGameDragEvent = {
  event: DragEvent;
  game: LibraryGameOption;
};

@Component({
  selector: 'app-weekly-schedule-sidebar',
  templateUrl: './weekly-schedule-sidebar.component.html',
  styleUrls: ['./weekly-schedule-sidebar.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonIcon],
})
export class WeeklyScheduleSidebarComponent {
  readonly calendarGroups = input<SidebarCalendarGroup[]>([]);
  readonly groupVisibility = input<Record<WeeklyScheduleCalendarGroupId, boolean>>({
    quests: true,
    sessions: true,
  });
  readonly questGroups = input<SidebarQuestGroup[]>([]);
  readonly folders = input<QuestFolder[]>([]);
  readonly games = input<LibraryGameOption[]>([]);
  readonly pendingQuestId = input<number | null>(null);
  readonly pendingGameId = input<number | null>(null);
  readonly activeDragId = input<string | null>(null);

  readonly questSearch = model('');
  readonly gameSearch = model('');

  readonly toggleGroup = output<WeeklyScheduleCalendarGroupId>();
  readonly selectQuest = output<Quest>();
  readonly selectGame = output<LibraryGameOption>();
  readonly startQuestDrag = output<SidebarQuestDragEvent>();
  readonly startGameDrag = output<SidebarGameDragEvent>();
  readonly endDrag = output<void>();

  protected isDraggingItem(id: string): boolean {
    return this.activeDragId() === id;
  }

  protected folderColor(folderId: number | null | undefined): string {
    return scheduleFolderColor(this.folders(), folderId);
  }

  protected folderName(folder: QuestFolder | null): string {
    return folder ? `${folder.emoji} ${folder.name}`.trim() : 'Unfiled';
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

  protected questScheduleLabel(quest: Quest): string {
    if (!quest.scheduledStartAt || !quest.scheduledEndAt) {
      return '';
    }

    return formatTimeRange(quest.scheduledStartAt, quest.scheduledEndAt);
  }

  protected trackByQuestGroup(_: number, group: SidebarQuestGroup): string {
    return group.key;
  }

  protected trackByQuest(_: number, quest: Quest): number {
    return quest.id;
  }

  protected trackByGame(_: number, game: LibraryGameOption): number {
    return game.myGameId;
  }
}
