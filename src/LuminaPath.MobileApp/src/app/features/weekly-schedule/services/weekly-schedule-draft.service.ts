import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { QuestBoardService, QuestMutationResult } from '../../quests/services/quest-board.service';
import { GamingSession, GamingSessionService } from '../../planning/services/gaming-session.service';
import { QuestScheduleDraft, SessionScheduleDraft } from '../domain/weekly-schedule.drafts';

@Injectable({ providedIn: 'root' })
export class WeeklyScheduleDraftService {
  private readonly quests = inject(QuestBoardService);
  private readonly sessions = inject(GamingSessionService);

  async saveQuest(draft: QuestScheduleDraft, range: { start: Date; end: Date }) {
    const title = draft.title.trim();
    let result: QuestMutationResult | null = null;
    if (draft.mode === 'create') {
      result = await this.quests.createQuest({
        title,
        notes: draft.notes.trim() || null,
        type: draft.type,
        priority: draft.priority,
        recurrence: draft.recurrence,
        dueDate: draft.scheduledDate,
        scheduledStartAt: range.start.toISOString(),
        scheduledEndAt: range.end.toISOString(),
        folderId: draft.folderId,
        myGameId: draft.myGameId,
      });
    } else if (draft.questId != null) {
      result = await this.quests.updateQuest(draft.questId, {
        title,
        notes: draft.notes.trim(),
        type: draft.type,
        priority: draft.priority,
        recurrence: draft.recurrence,
        dueDate: draft.scheduledDate,
        scheduledStartAt: range.start.toISOString(),
        scheduledEndAt: range.end.toISOString(),
        editScope: draft.editScope,
        folderId: draft.folderId ?? undefined,
        clearFolder: draft.folderId == null,
        myGameId: draft.myGameId ?? undefined,
        clearMyGame: draft.myGameId == null,
      });
    }

    return result;
  }

  saveSession(session: GamingSession, draft: SessionScheduleDraft, scheduledAt: Date) {
    return firstValueFrom(this.sessions.update(session.id, {
      id: session.id,
      myGameId: draft.myGameId,
      scheduledAt: scheduledAt.toISOString(),
      durationMinutes: draft.durationMinutes,
      completed: draft.completed,
      completedAt: session.completedAt,
      notes: draft.notes.trim() || null,
    }));
  }
}
