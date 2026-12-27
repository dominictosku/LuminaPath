import { LibraryQueryService, CalendarRelease } from 'src/app/features/library/services/library-query.service';
import { inject } from '@angular/core';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { firstValueFrom } from 'rxjs';
import { Quest, QuestBoardService, QuestFolder } from '../../../quests/services/quest-board.service';
import { GamingSession, GamingSessionService } from '../../services/gaming-session.service';
import { LibraryGameOption } from '../domain/weekly-schedule.drafts';
import { SessionWindow, expandedSessionWindow, sessionWindowContains, upsertSessionInWindow } from '../domain/weekly-schedule.view';

export const WeeklyScheduleStore = signalStore(
  withState({
    quests: [] as Quest[],
    folders: [] as QuestFolder[],
    games: [] as LibraryGameOption[],
    releases: [] as CalendarRelease[],
    sessions: [] as GamingSession[],
    overviewSessions: [] as GamingSession[],
    overviewRange: null as SessionWindow | null,
    loaded: false,
    loading: true,
    overviewLoading: false,
  }),
  withMethods(store => {
    const quests = inject(QuestBoardService);
    const sessions = inject(GamingSessionService);
    const library = inject(LibraryQueryService);
    let weekRevision = 0;
    let overviewRevision = 0;

    return {
      async loadWeek(range: SessionWindow, refresh = false) {
        const revision = ++weekRevision;
        const reload = refresh || !store.loaded();
        patchState(store, { loading: true });
        try {
          const [week, board, owned] = await Promise.all([
            firstValueFrom(sessions.list(range)),
            reload ? quests.getBoard() : null,
            reload ? firstValueFrom(library.gameOptions()) : null,
          ]);
          if (revision !== weekRevision) return false;
          if (board && owned) {
            patchState(store, {
              quests: board.quests,
              folders: [...(board.folders ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
              games: owned,
              loaded: true,
            });
          }
          patchState(store, { sessions: week });
          return true;
        } catch (error) {
          if (revision === weekRevision) throw error;
          return false;
        } finally {
          if (revision === weekRevision) patchState(store, { loading: false });
        }
      },

      invalidateOverview(): void {
        overviewRevision++;
        patchState(store, { overviewRange: null, overviewLoading: false });
      },

      async loadOverview(range: SessionWindow, refresh = false) {
        const revision = ++overviewRevision;
        if (!refresh && sessionWindowContains(store.overviewRange(), range)) {
          patchState(store, { overviewLoading: false });
          return true;
        }
        const expanded = expandedSessionWindow(range, 42);
        patchState(store, { overviewLoading: true });
        try {
          const [result, releases] = await Promise.all([
            firstValueFrom(sessions.list(expanded)),
            firstValueFrom(library.releases(expanded)),
          ]);
          if (revision !== overviewRevision) return false;
          patchState(store, { overviewRange: expanded, overviewSessions: result, releases });
          return true;
        } catch (error) {
          if (revision === overviewRevision) throw error;
          return false;
        } finally {
          if (revision === overviewRevision) patchState(store, { overviewLoading: false });
        }
      },

      upsertQuest(quest: Quest) {
        const current = store.quests();
        patchState(store, { quests: current.some(q => q.id === quest.id)
          ? current.map(q => q.id === quest.id ? quest : q) : [quest, ...current] });
      },
      removeQuest(id: number) {
        patchState(store, { quests: store.quests().filter(q => q.id !== id) });
      },
      upsertSession(session: GamingSession, week: SessionWindow) {
        const overview = store.overviewRange();
        patchState(store, {
          sessions: upsertSessionInWindow(store.sessions(), session, week),
          overviewSessions: overview ? upsertSessionInWindow(store.overviewSessions(), session, overview) : [],
        });
      },
      removeSession(id: number) {
        patchState(store, {
          sessions: store.sessions().filter(s => s.id !== id),
          overviewSessions: store.overviewSessions().filter(s => s.id !== id),
        });
      },
    };
  }),
);
