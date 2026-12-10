import type { ApiJsonResponse, ApiSchemas } from './api-schema.types';

describe('OpenAPI generated schema contracts', () => {
  it('exposes strongly typed backend response schemas for core API paths', () => {
    const psnStatus: ApiJsonResponse<'/api/imports/psn/status', 'get'> = {
      configured: true,
      psnOnlineId: 'PlayerOne',
      psnAccountId: 'acc-1',
    };
    const trophies: ApiJsonResponse<'/api/Statistics/psn-trophies', 'get'> = {
      bronze: 10,
      silver: 5,
      gold: 2,
      platinum: 1,
      total: 18,
    };
    const questBoard: ApiSchemas['QuestBoardDto'] = {
      xp: 100,
      currentStreakDays: 3,
      longestStreakDays: 7,
      quests: [],
      skills: [],
      folders: [],
      achievements: [],
    };

    expect(psnStatus.configured).toBe(true);
    expect(trophies.total).toBe(18);
    expect(questBoard.xp).toBe(100);
  });
});
