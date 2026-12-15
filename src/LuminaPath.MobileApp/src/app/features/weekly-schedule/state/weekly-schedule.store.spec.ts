import { TestBed } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { GameService } from '../../games/services/game.service';
import { MyGameService } from '../../my-games/services/my-game.service';
import { QuestBoardService } from '../../quests/services/quest-board.service';
import { GamingSession, GamingSessionService } from '../../planning/services/gaming-session.service';
import { weekSessionWindow } from '../domain/weekly-schedule.view';
import { WeeklyScheduleStore } from './weekly-schedule.store';

describe('WeeklyScheduleStore', () => {
  it('ignores a stale week response and refreshes the board on re-entry', async () => {
    const first = new Subject<GamingSession[]>();
    const list = vi.fn().mockReturnValueOnce(first).mockReturnValue(of([{ id: 2 }]));
    const getBoard = vi.fn().mockResolvedValue({ quests: [], folders: [] });
    const catalog = { getAll: () => of({ data: [] }) };
    TestBed.configureTestingModule({ providers: [
      WeeklyScheduleStore,
      { provide: GamingSessionService, useValue: { list } },
      { provide: QuestBoardService, useValue: { getBoard } },
      { provide: GameService, useValue: catalog },
      { provide: MyGameService, useValue: catalog },
    ] });
    const store = TestBed.inject(WeeklyScheduleStore);
    const range = weekSessionWindow(new Date(2026, 1, 9));
    const old = store.loadWeek(weekSessionWindow(new Date(2026, 1, 2)));
    await store.loadWeek(range);
    first.next([]);
    expect(await old).toBe(false);
    expect(store.sessions()[0].id).toBe(2);
    await store.loadWeek(range);
    expect(getBoard).toHaveBeenCalledTimes(2);
    await store.loadWeek(range, true);
    expect(getBoard).toHaveBeenCalledTimes(3);
  });
});
