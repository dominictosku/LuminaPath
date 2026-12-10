import { TestBed } from '@angular/core/testing';

import { QuestBoardFeedbackService } from './quest-board-feedback.service';

describe('QuestBoardFeedbackService', () => {
  let service: QuestBoardFeedbackService;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [QuestBoardFeedbackService],
    });
    service = TestBed.inject(QuestBoardFeedbackService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('auto-clears toast messages', () => {
    service.showToast('Saved');

    expect(service.toastMessage()).toBe('Saved');
    vi.advanceTimersByTime(2600);
    expect(service.toastMessage()).toBe('');
  });

  it('tracks recently completed quests for the celebration window', () => {
    service.triggerCelebration(42);

    expect(service.isRecentlyCompleted(42)).toBe(true);
    vi.advanceTimersByTime(1200);
    expect(service.isRecentlyCompleted(42)).toBe(false);
  });

  it('clears only the current achievement toast', () => {
    service.showAchievementToast({
      code: 'first',
      title: 'First',
      description: 'First achievement',
      icon: 'trophy-outline',
      unlockedAt: '2026-05-27T00:00:00.000Z',
    });
    vi.advanceTimersByTime(1000);
    service.showAchievementToast({
      code: 'second',
      title: 'Second',
      description: 'Second achievement',
      icon: 'star-outline',
      unlockedAt: '2026-05-27T00:00:00.000Z',
    });

    vi.advanceTimersByTime(3500);
    expect(service.achievementToast()?.code).toBe('second');
    vi.advanceTimersByTime(1000);
    expect(service.achievementToast()).toBeNull();
  });
});
