import { TestBed } from '@angular/core/testing';
import { throwError } from 'rxjs';
import { vi } from 'vitest';
import { Quest, QuestBoardService } from '../../../quests/services/quest-board.service';
import { GamingSession, GamingSessionService } from '../../services/gaming-session.service';
import { WeeklyScheduleMutations } from './weekly-schedule-mutations';

describe('WeeklyScheduleMutations', () => {
  const day = new Date(2026, 3, 10);
  const quests = { materializeOccurrence: vi.fn(), updateQuest: vi.fn() };
  const sessions = { update: vi.fn() };
  let mutations: WeeklyScheduleMutations;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [
      { provide: QuestBoardService, useValue: quests },
      { provide: GamingSessionService, useValue: sessions },
    ] });
    mutations = TestBed.inject(WeeklyScheduleMutations);
  });

  it('moves one occurrence, preserving its original day and clipping the range at midnight', async () => {
    await mutations.moveOccurrence({
      type: 'questOccurrence', questId: 17, occurrenceDate: '2026-04-08',
      scheduledStartAt: '2026-04-08T12:00:00Z', scheduledEndAt: '2026-04-08T13:30:00Z',
    }, day, 23 * 60 + 30);
    expect(quests.materializeOccurrence).toHaveBeenCalledWith(17, {
      occurrenceDate: '2026-04-08',
      scheduledStartAt: new Date(2026, 3, 10, 23, 30).toISOString(),
      scheduledEndAt: new Date(2026, 3, 11).toISOString(),
    });
  });

  it('restores the original quest after a rejected move', async () => {
    const original = { id: 4, dueDate: '2026-04-09' } as Quest;
    const display = vi.fn();
    quests.updateQuest.mockRejectedValueOnce(new Error('Failed'));

    await expect(mutations.scheduleQuest(original, day, 600, display)).rejects.toThrow('Failed');
    expect(display).toHaveBeenNthCalledWith(1, expect.objectContaining({ dueDate: '2026-04-10' }));
    expect(display).toHaveBeenLastCalledWith(original);
  });

  it.each([404, 503])('rolls back the session unless the server removed it (%i)', async status => {
    const original = { id: 4, durationMinutes: 60 } as GamingSession;
    const display = vi.fn();
    sessions.update.mockReturnValueOnce(throwError(() => ({ status })));

    await expect(mutations.moveSession(original, day, 600, display)).rejects.toMatchObject({ status });
    expect(display).toHaveBeenCalledTimes(status === 404 ? 1 : 2);
    if (status !== 404) expect(display).toHaveBeenLastCalledWith(original);
  });
});
