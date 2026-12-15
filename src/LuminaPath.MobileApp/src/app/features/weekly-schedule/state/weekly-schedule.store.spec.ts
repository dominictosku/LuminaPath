import { LibraryQueryService } from 'src/app/features/library/services/library-query.service';
import { TestBed } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { QuestBoardService } from '../../quests/services/quest-board.service';
import { GamingSession, GamingSessionService } from '../../planning/services/gaming-session.service';
import { weekSessionWindow } from '../domain/weekly-schedule.view';
import { WeeklyScheduleStore } from './weekly-schedule.store';

describe('WeeklyScheduleStore', () => {
  it('ignores a stale week response and refreshes the board on re-entry', async () => {
    const first = new Subject<GamingSession[]>();
    const list = vi.fn().mockReturnValueOnce(first).mockReturnValue(of([{ id: 2 }]));
    const getBoard = vi.fn().mockResolvedValue({ quests: [], folders: [] });
    const catalog = { gameOptions: () => of([]), releases: () => of([]) };
    TestBed.configureTestingModule({ providers: [
      WeeklyScheduleStore,
      { provide: GamingSessionService, useValue: { list } },
      { provide: QuestBoardService, useValue: { getBoard } },
      { provide: LibraryQueryService, useValue: catalog },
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
