import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Quest, QuestBoardService, QuestMutationResult } from '../../../quests/services/quest-board.service';
import { GamingSession, GamingSessionService } from '../../services/gaming-session.service';
import { clampedDuration, questDurationMinutes } from '../domain/weekly-schedule.drafts';
import { dateAtMinutes, dateKey } from '../domain/weekly-schedule.helpers';
import type { DragPayload } from '../domain/weekly-schedule.drag';

type Occurrence = Extract<DragPayload, { type: 'questOccurrence' }>;

function scheduledRange(day: Date, minutes: number, duration: number) {
  const start = dateAtMinutes(day, minutes);
  const end = new Date(start);
  end.setMinutes(start.getMinutes() + clampedDuration(minutes, duration));
  return { scheduledStartAt: start.toISOString(), scheduledEndAt: end.toISOString() };
}

@Injectable({ providedIn: 'root' })
export class WeeklyScheduleMutations {
  private readonly quests = inject(QuestBoardService);
  private readonly sessions = inject(GamingSessionService);

  materialize(questId: number, occurrenceDate: string, scheduledStartAt: string, scheduledEndAt: string) {
    return this.quests.materializeOccurrence(questId, { occurrenceDate, scheduledStartAt, scheduledEndAt });
  }

  moveOccurrence(occurrence: Occurrence, day: Date, minutes: number) {
    // The original date identifies the recurrence even when the drop crosses days.
    const range = scheduledRange(day, minutes, questDurationMinutes(occurrence));
    return this.materialize(occurrence.questId, occurrence.occurrenceDate, range.scheduledStartAt, range.scheduledEndAt);
  }

  async scheduleQuest(
    quest: Quest, day: Date, minutes: number, display: (item: Quest) => void,
  ): Promise<QuestMutationResult> {
    const range = scheduledRange(day, minutes, questDurationMinutes(quest));
    const changes = { dueDate: dateKey(day), ...range };
    display({ ...quest, ...changes });
    try {
      return await this.quests.updateQuest(quest.id, { ...changes, editScope: 'occurrence' });
    } catch (error) {
      display(quest);
      throw error;
    }
  }

  createSession(myGameId: number | null, day: Date, minutes: number) {
    return firstValueFrom(this.sessions.create({
      myGameId,
      scheduledAt: dateAtMinutes(day, minutes).toISOString(),
      durationMinutes: clampedDuration(minutes, 90),
      completed: false,
      notes: null,
    }));
  }

  async moveSession(
    session: GamingSession, day: Date, minutes: number, display: (item: GamingSession) => void,
  ): Promise<void> {
    const changes = {
      scheduledAt: dateAtMinutes(day, minutes).toISOString(),
      durationMinutes: clampedDuration(minutes, session.durationMinutes),
    };
    display({ ...session, ...changes });
    try {
      const { id, myGameId, completed, completedAt, notes } = session;
      const updated = await firstValueFrom(this.sessions.update(id, {
        id, myGameId, ...changes, completed, completedAt, notes,
      }));
      display(updated);
    } catch (error) {
      if (!isMissing(error)) display(session);
      throw error;
    }
  }
}

export function isMissing(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'status' in error && error.status === 404;
}
