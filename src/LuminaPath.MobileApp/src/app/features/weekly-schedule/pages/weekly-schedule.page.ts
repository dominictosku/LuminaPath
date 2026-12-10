import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, OnInit, ViewChild, inject } from '@angular/core';
import { IonContent, IonIcon, IonSpinner } from '@ionic/angular/standalone';
import { firstValueFrom } from 'rxjs';

import { MediaFilter } from 'src/app/core/entities/mediaFilter';
import { Game } from '../../games/models/games.model';
import { GameService } from '../../games/services/game.service';
import { MyGameService } from '../../my-games/services/my-game.service';
import { QuestBoardService } from '../../quests/services/quest-board.service';
import type {
  Quest,
  QuestFolder,
  QuestMutationResult,
  QuestRecurrence,
} from '../../quests/services/quest-board.service';
import { GamingSession, GamingSessionService } from '../../planning/services/gaming-session.service';
import { hasRecurrence as hasCalendarRecurrence } from '../../planning/domain/planning-calendar.helpers';
import { PlanningCalendarService } from '../../planning/services/planning-calendar.service';
import type {
  CalendarMode,
  PlanningCalendarDay,
  TimelineEvent,
} from '../../planning/services/planning-calendar.service';
import {
  HOUR_HEIGHT,
  SLOT_MINUTES,
  WEEK_END_HOUR,
  WEEK_START_HOUR,
  WeekScheduleBlock,
  WeekScheduleDay,
  buildWeekDays,
  dateAtMinutes,
  dateKey,
  eventHeight,
  eventTop,
  formatTimeRange,
  minutesSinceDayStart,
  shiftWeek,
  startOfWeek,
  timeLabelFromMinutes,
  weekTitle,
} from '../domain/weekly-schedule.helpers';
import {
  buildWeeklyScheduleBlocksByDay,
  folderColor as scheduleFolderColor,
  isScheduledQuest,
  type WeeklyScheduleCalendarGroupId,
} from '../domain/weekly-schedule.builder';
import {
  clampedDuration,
  combineDateTime,
  createQuestDraftForSlot,
  editQuestDraftForQuest,
  questDraftRange,
  questDurationMinutes,
  sessionDraftForSession,
  toLibraryGame,
  type LibraryGameOption,
  type QuestScheduleDraft,
  type SessionScheduleDraft,
} from '../domain/weekly-schedule.drafts';
import type { DragPayload } from '../domain/weekly-schedule.drag';
import {
  buildSidebarQuestGroups,
  cloneSessionWindow,
  expandedSessionWindow,
  overviewSessionWindow,
  sessionWindowContains,
  upsertSessionInWindow,
  visibleGames as visibleGameOptions,
  weekSessionWindow,
  type SessionWindow,
  type SidebarQuestGroup,
} from '../domain/weekly-schedule.view';
import {
  WeeklyScheduleModalsComponent,
  type SlotActionDraft,
} from '../components/weekly-schedule-modals/weekly-schedule-modals.component';
import { WeeklyScheduleOverviewComponent } from '../components/weekly-schedule-overview/weekly-schedule-overview.component';
import {
  WeeklyScheduleSidebarComponent,
  type SidebarCalendarGroup,
} from '../components/weekly-schedule-sidebar/weekly-schedule-sidebar.component';
import { WeeklyScheduleDragController } from '../services/weekly-schedule-drag.controller';

type CalendarGroupId = WeeklyScheduleCalendarGroupId;
type ScheduleViewMode = 'planner' | 'overview';
type ScheduleLoadOptions = {
  autoScrollCalendar?: boolean;
  restoreCalendarScrollTop?: number;
  forceBoard?: boolean;
  forceLibrary?: boolean;
};

@Component({
  selector: 'app-weekly-schedule',
  templateUrl: './weekly-schedule.page.html',
  styleUrls: ['./weekly-schedule.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonContent,
    IonIcon,
    IonSpinner,
    WeeklyScheduleModalsComponent,
    WeeklyScheduleOverviewComponent,
    WeeklyScheduleSidebarComponent,
  ],
})
export class WeeklySchedulePage implements OnInit, AfterViewInit {
  private questService = inject(QuestBoardService);
  private gameService = inject(GameService);
  private myGameService = inject(MyGameService);
  private sessionService = inject(GamingSessionService);
  private planningCalendar = inject(PlanningCalendarService);
  private readonly cdr = inject(ChangeDetectorRef);

  protected readonly drag = new WeeklyScheduleDragController();

  protected readonly hours = Array.from(
    { length: WEEK_END_HOUR - WEEK_START_HOUR },
    (_, index) => WEEK_START_HOUR + index,
  );
  protected readonly slots = Array.from(
    { length: ((WEEK_END_HOUR - WEEK_START_HOUR) * 60) / SLOT_MINUTES },
    (_, index) => WEEK_START_HOUR * 60 + index * SLOT_MINUTES,
  );
  protected readonly dayHeight = (WEEK_END_HOUR - WEEK_START_HOUR) * HOUR_HEIGHT;
  protected readonly slotHeight = HOUR_HEIGHT / 2;
  protected readonly timezoneLabel = this.resolveTimezoneLabel();

  protected weekAnchor = startOfWeek(new Date());
  protected weekDays: WeekScheduleDay[] = buildWeekDays(this.weekAnchor);
  protected title = weekTitle(this.weekAnchor);
  protected isLoading = true;
  protected isOverviewLoading = false;
  protected isSaving = false;
  protected viewMode: ScheduleViewMode = 'planner';
  protected overviewMode: CalendarMode = 'week';
  protected overviewAnchor = this.planningCalendar.startOfToday();
  protected overviewTitle = '';
  protected overviewDays: PlanningCalendarDay[] = [];
  protected errorMessage = '';
  protected questSearch = '';
  protected gameSearch = '';
  protected draft: QuestScheduleDraft | null = null;
  protected sessionDraft: SessionScheduleDraft | null = null;
  protected slotActionDraft: SlotActionDraft | null = null;
  protected draftError = '';
  protected sessionDraftError = '';
  protected pendingQuestId: number | null = null;
  protected pendingGameId: number | null = null;
  protected groupVisibility: Record<CalendarGroupId, boolean> = {
    quests: true,
    sessions: true,
  };

  private quests: Quest[] = [];
  private folders: QuestFolder[] = [];
  private sessions: GamingSession[] = [];
  private overviewSessions: GamingSession[] = [];
  private overviewSessionRange: SessionWindow | null = null;
  private games: LibraryGameOption[] = [];
  private allGames: Game[] = [];
  private boardLoaded = false;
  private libraryLoaded = false;
  private readonly overviewCachePaddingDays = 42;
  private readonly defaultCalendarStartMinutes = 6 * 60;
  private calendarAutoScrollQueued = false;
  protected blocksByDay = new Map<string, WeekScheduleBlock[]>();

  @ViewChild('calendarScroll') private calendarScroll?: ElementRef<HTMLElement>;

  async ngOnInit(): Promise<void> {
    await this.load({ autoScrollCalendar: true });
  }

  ngAfterViewInit(): void {
    this.queueCalendarAutoScroll();
  }

  protected async load(options: ScheduleLoadOptions = {}): Promise<void> {
    this.isLoading = true;
    this.errorMessage = '';
    try {
      const weekWindow = weekSessionWindow(this.weekAnchor);
      const calendarWindow = overviewSessionWindow(this.overviewMode, this.overviewAnchor);
      const shouldLoadBoard = options.forceBoard || !this.boardLoaded;
      const shouldLoadLibrary = options.forceLibrary || !this.libraryLoaded;
      const shouldLoadOverview = !sessionWindowContains(this.overviewSessionRange, calendarWindow);
      const expandedOverviewWindow = shouldLoadOverview
        ? expandedSessionWindow(calendarWindow, this.overviewCachePaddingDays)
        : null;

      const [board, sessions, overviewSessions, library] = await Promise.all([
        shouldLoadBoard ? this.questService.getBoard() : Promise.resolve(null),
        firstValueFrom(this.sessionService.list(weekWindow)),
        expandedOverviewWindow
          ? firstValueFrom(this.sessionService.list(expandedOverviewWindow))
          : Promise.resolve(null),
        shouldLoadLibrary
          ? Promise.all([
            firstValueFrom(this.myGameService.getAll(this.libraryFilter())),
            firstValueFrom(this.gameService.getAll(this.libraryFilter())),
          ])
          : Promise.resolve(null),
      ]);

      if (board) {
        this.quests = board.quests ?? [];
        this.folders = [...(board.folders ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
        this.boardLoaded = true;
      }
      this.sessions = sessions ?? [];
      if (expandedOverviewWindow && overviewSessions) {
        this.setOverviewSessionCache(expandedOverviewWindow, overviewSessions);
      }
      if (library) {
        const [myGames, games] = library;
        this.games = (myGames.data ?? [])
          .map(toLibraryGame)
          .filter((item): item is LibraryGameOption => item !== null)
          .sort((a, b) => a.gameName.localeCompare(b.gameName));
        this.allGames = games.data ?? [];
        this.libraryLoaded = true;
      }
      this.rebuildCalendar();
      this.buildOverviewCalendar();
    } catch {
      this.errorMessage = 'Weekly schedule could not be loaded.';
    } finally {
      this.isLoading = false;
      if (options.restoreCalendarScrollTop !== undefined) {
        this.queueCalendarScrollRestore(options.restoreCalendarScrollTop);
      }
      if (options.autoScrollCalendar) {
        this.queueCalendarAutoScroll();
      }
      this.cdr.markForCheck();
    }
  }

  protected async shift(direction: -1 | 1): Promise<void> {
    const scrollTop = this.calendarScroll?.nativeElement.scrollTop ?? 0;
    this.weekAnchor = shiftWeek(this.weekAnchor, direction);
    await this.load({ restoreCalendarScrollTop: scrollTop });
  }

  protected async today(): Promise<void> {
    this.weekAnchor = startOfWeek(new Date());
    await this.load({ autoScrollCalendar: true });
  }

  protected async setViewMode(mode: ScheduleViewMode): Promise<void> {
    if (this.viewMode === mode) {
      return;
    }

    this.viewMode = mode;
    if (mode === 'planner') {
      this.queueCalendarAutoScroll();
    }
    if (mode === 'overview' && this.overviewDays.length === 0) {
      await this.refreshOverviewCalendar();
    }
  }

  protected async shiftOverview(direction: -1 | 1): Promise<void> {
    this.overviewAnchor = this.planningCalendar.shiftAnchor(this.overviewAnchor, this.overviewMode, direction);
    await this.refreshOverviewCalendar();
  }

  protected async overviewToday(): Promise<void> {
    this.overviewAnchor = this.planningCalendar.startOfToday();
    await this.refreshOverviewCalendar();
  }

  protected async setOverviewMode(mode: CalendarMode): Promise<void> {
    if (this.overviewMode === mode) {
      return;
    }

    this.overviewMode = mode;
    await this.refreshOverviewCalendar();
  }

  protected async openPlannerDay(day: PlanningCalendarDay): Promise<void> {
    this.viewMode = 'planner';
    const nextAnchor = startOfWeek(day.date);
    const sameWeek = dateKey(nextAnchor) === dateKey(startOfWeek(this.weekAnchor));
    this.weekAnchor = nextAnchor;
    if (sameWeek) {
      this.rebuildCalendar();
      this.queueCalendarAutoScroll();
      this.cdr.markForCheck();
      return;
    }

    await this.load({ autoScrollCalendar: true });
  }

  protected async openOverviewEvent(event: TimelineEvent, day: PlanningCalendarDay, clickEvent: MouseEvent): Promise<void> {
    clickEvent.stopPropagation();
    if (event.kind === 'quest') {
      if (event.projected) {
        await this.openProjectedOverviewQuest(event, day);
        return;
      }

      this.openQuestById(event.sourceId);
      return;
    }

    if (event.kind === 'session') {
      this.openSessionById(event.sourceId);
      return;
    }

    await this.openPlannerDay(day);
  }

  protected toggleGroup(group: CalendarGroupId): void {
    this.groupVisibility = {
      ...this.groupVisibility,
      [group]: !this.groupVisibility[group],
    };
    this.rebuildCalendar();
  }

  protected calendarGroups(): SidebarCalendarGroup[] {
    return [
      {
        id: 'quests',
        label: 'Scheduled quests',
        count: this.quests.filter(isScheduledQuest).length,
        color: '#7c3aed',
        icon: 'sparkles-outline',
      },
      {
        id: 'sessions',
        label: 'Gaming sessions',
        count: this.sessions.length,
        color: '#06b6d4',
        icon: 'game-controller-outline',
      },
    ];
  }

  protected sidebarQuestGroups(): SidebarQuestGroup[] {
    return buildSidebarQuestGroups(this.quests, this.folders, this.questSearch);
  }

  protected visibleGames(): LibraryGameOption[] {
    return visibleGameOptions(this.games, this.gameSearch);
  }

  protected blocksForDay(day: WeekScheduleDay): WeekScheduleBlock[] {
    return this.blocksByDay.get(day.key) ?? [];
  }

  protected openCreateQuest(day: WeekScheduleDay, minutes: number): void {
    const selectedGame = this.pendingGameId == null
      ? null
      : this.games.find((game) => game.myGameId === this.pendingGameId) ?? null;

    this.draft = createQuestDraftForSlot(day, minutes, selectedGame);
    this.sessionDraft = null;
    this.slotActionDraft = null;
    this.draftError = '';
  }

  protected openSlotActions(day: WeekScheduleDay, minutes: number): void {
    const selectedQuest = this.pendingQuestId == null
      ? null
      : this.quests.find((quest) => quest.id === this.pendingQuestId) ?? null;
    const selectedGame = this.pendingGameId == null
      ? null
      : this.games.find((game) => game.myGameId === this.pendingGameId) ?? null;
    this.slotActionDraft = {
      day,
      minutes,
      game: selectedGame,
      quest: selectedQuest,
    };
    this.draft = null;
    this.sessionDraft = null;
  }

  protected closeSlotActions(): void {
    this.slotActionDraft = null;
  }

  protected async planQuestFromSlot(): Promise<void> {
    if (!this.slotActionDraft) return;
    const { day, minutes, quest } = this.slotActionDraft;
    this.slotActionDraft = null;
    if (quest) {
      this.pendingQuestId = null;
      await this.scheduleQuestAt(quest, day.date, minutes);
      return;
    }

    this.openCreateQuest(day, minutes);
  }

  protected async createSessionFromSlot(): Promise<void> {
    if (!this.slotActionDraft) return;
    const { day, minutes, game } = this.slotActionDraft;
    this.slotActionDraft = null;
    await this.createSessionAt(game?.myGameId ?? null, day.date, minutes);
  }

  protected async openQuest(block: WeekScheduleBlock): Promise<void> {
    if (block.kind !== 'quest') return;
    if (block.projected) {
      await this.openProjectedQuestBlock(block);
      return;
    }

    const questId = block.sourceId ?? Number(block.id.replace('quest-', ''));
    this.openQuestById(questId);
  }

  protected closeDraft(): void {
    this.draft = null;
    this.draftError = '';
  }

  protected closeSessionDraft(): void {
    this.sessionDraft = null;
    this.sessionDraftError = '';
  }

  protected async saveDraft(): Promise<void> {
    if (!this.draft || this.isSaving) return;
    const title = this.draft.title.trim();
    if (!title) {
      this.draftError = 'Title is required.';
      return;
    }

    const range = questDraftRange(this.draft);
    if (!range) {
      this.draftError = 'Pick a valid time range.';
      return;
    }

    this.isSaving = true;
    this.draftError = '';
    try {
      let result: QuestMutationResult | null = null;
      if (this.draft.mode === 'create') {
        result = await this.questService.createQuest({
          title,
          notes: this.draft.notes.trim() || null,
          type: this.draft.type,
          priority: this.draft.priority,
          recurrence: this.draft.recurrence,
          dueDate: this.draft.scheduledDate,
          scheduledStartAt: range.start.toISOString(),
          scheduledEndAt: range.end.toISOString(),
          folderId: this.draft.folderId,
          myGameId: this.draft.myGameId,
        });
      } else if (this.draft.questId != null) {
        result = await this.questService.updateQuest(this.draft.questId, {
          title,
          notes: this.draft.notes.trim(),
          type: this.draft.type,
          priority: this.draft.priority,
          recurrence: this.draft.recurrence,
          dueDate: this.draft.scheduledDate,
          scheduledStartAt: range.start.toISOString(),
          scheduledEndAt: range.end.toISOString(),
          editScope: this.draft.editScope,
          folderId: this.draft.folderId ?? undefined,
          clearFolder: this.draft.folderId == null,
          myGameId: this.draft.myGameId ?? undefined,
          clearMyGame: this.draft.myGameId == null,
        });
      }

      if (result) {
        this.applyQuestMutation(result);
      }
      this.closeDraft();
    } catch {
      this.draftError = 'Quest could not be saved.';
    } finally {
      this.isSaving = false;
      this.cdr.markForCheck();
    }
  }

  protected async clearDraftSchedule(): Promise<void> {
    if (!this.draft || this.draft.mode !== 'edit' || this.draft.questId == null || this.isSaving) return;
    this.isSaving = true;
    try {
      const result = await this.questService.updateQuest(this.draft.questId, {
        clearSchedule: true,
        editScope: this.draft.editScope,
      });
      this.applyQuestMutation(result);
      this.closeDraft();
    } catch {
      this.draftError = 'Schedule could not be cleared.';
    } finally {
      this.isSaving = false;
      this.cdr.markForCheck();
    }
  }

  protected async deleteDraftQuest(): Promise<void> {
    if (!this.draft || this.draft.mode !== 'edit' || this.draft.questId == null || this.isSaving) return;
    this.isSaving = true;
    try {
      await this.questService.deleteQuest(this.draft.questId);
      this.removeQuest(this.draft.questId);
      this.closeDraft();
    } catch {
      this.draftError = 'Quest could not be deleted.';
    } finally {
      this.isSaving = false;
      this.cdr.markForCheck();
    }
  }

  protected async toggleDraftComplete(): Promise<void> {
    if (!this.draft || this.draft.mode !== 'edit' || this.draft.questId == null || this.isSaving) return;
    const quest = this.quests.find((item) => item.id === this.draft!.questId);
    if (!quest) return;
    this.isSaving = true;
    try {
      const result = await this.questService.updateQuest(quest.id, { completed: !quest.completed });
      this.applyQuestMutation(result);
      this.closeDraft();
    } catch {
      this.draftError = 'Quest could not be updated.';
    } finally {
      this.isSaving = false;
      this.cdr.markForCheck();
    }
  }

  protected async openBlock(event: MouseEvent, block: WeekScheduleBlock): Promise<void> {
    event.stopPropagation();
    if (block.kind === 'quest') {
      await this.openQuest(block);
      return;
    }

    this.openSession(block);
  }

  protected openSession(block: WeekScheduleBlock): void {
    if (block.kind !== 'session') return;
    const sessionId = Number(block.id.replace('session-', ''));
    this.openSessionById(sessionId);
  }

  protected openQuestById(questId: number): void {
    const quest = this.quests.find((item) => item.id === questId);
    if (!quest) return;

    this.draft = editQuestDraftForQuest(quest, {
      defaultStartMinutes: this.defaultCalendarStartMinutes,
    });
    this.sessionDraft = null;
    this.slotActionDraft = null;
    this.draftError = '';
  }

  protected openSessionById(sessionId: number): void {
    const session = this.sessions.find((item) => item.id === sessionId)
      ?? this.overviewSessions.find((item) => item.id === sessionId);
    if (!session) return;

    this.sessionDraft = sessionDraftForSession(session);
    this.draft = null;
    this.slotActionDraft = null;
    this.sessionDraftError = '';
  }

  protected async saveSessionDraft(): Promise<void> {
    if (!this.sessionDraft || this.isSaving) return;
    const draft = this.sessionDraft;

    const scheduledAt = combineDateTime(draft.scheduledDate, draft.startTime);
    if (!scheduledAt || draft.durationMinutes <= 0) {
      this.sessionDraftError = 'Pick a valid date, time, and duration.';
      return;
    }

    const session = this.sessions.find((item) => item.id === draft.sessionId)
      ?? this.overviewSessions.find((item) => item.id === draft.sessionId);
    if (!session) return;

    this.isSaving = true;
    this.sessionDraftError = '';
    try {
      const updated = await firstValueFrom(this.sessionService.update(session.id, {
        id: session.id,
        myGameId: draft.myGameId,
        scheduledAt: scheduledAt.toISOString(),
        durationMinutes: draft.durationMinutes,
        completed: draft.completed,
        completedAt: session.completedAt,
        notes: draft.notes.trim() || null,
      }));
      this.upsertSession(updated);
      this.closeSessionDraft();
    } catch {
      this.sessionDraftError = 'Gaming session could not be saved.';
    } finally {
      this.isSaving = false;
      this.cdr.markForCheck();
    }
  }

  protected async toggleSessionDraftComplete(): Promise<void> {
    if (!this.sessionDraft || this.isSaving) return;
    this.sessionDraft.completed = !this.sessionDraft.completed;
    await this.saveSessionDraft();
  }

  protected async deleteSessionDraft(): Promise<void> {
    if (!this.sessionDraft || this.isSaving) return;
    const sessionId = this.sessionDraft.sessionId;
    this.isSaving = true;
    try {
      await firstValueFrom(this.sessionService.remove(sessionId));
      this.removeSession(sessionId);
      this.closeSessionDraft();
    } catch {
      this.sessionDraftError = 'Gaming session could not be deleted.';
    } finally {
      this.isSaving = false;
      this.cdr.markForCheck();
    }
  }

  protected selectGameForNextSlot(game: LibraryGameOption): void {
    this.pendingGameId = this.pendingGameId === game.myGameId ? null : game.myGameId;
    if (this.pendingGameId !== null) {
      this.pendingQuestId = null;
    }
  }

  protected selectQuestForNextSlot(quest: Quest): void {
    this.pendingQuestId = this.pendingQuestId === quest.id ? null : quest.id;
    if (this.pendingQuestId !== null) {
      this.pendingGameId = null;
    }
  }

  protected dragQuest(event: DragEvent, quest: Quest): void {
    this.drag.dragQuest(event, quest, this.folderColor(quest.folderId));
  }

  protected async dropOnSlot(event: DragEvent, day: WeekScheduleDay, minutes: number): Promise<void> {
    const payload = this.drag.extractDropPayload(event);
    if (!payload) return;

    if (payload.type === 'quest') {
      const quest = this.quests.find((item) => item.id === payload.questId);
      if (!quest) return;
      await this.scheduleQuestAt(quest, day.date, minutes);
      return;
    }

    if (payload.type === 'questOccurrence') {
      await this.scheduleProjectedOccurrenceAt(payload, day.date, minutes);
      return;
    }

    if (payload.type === 'session') {
      const session = this.sessions.find((item) => item.id === payload.sessionId);
      if (!session) return;
      await this.rescheduleSessionAt(session, day.date, minutes);
      return;
    }

    await this.createSessionAt(payload.myGameId, day.date, minutes);
  }

  protected blockTop(block: WeekScheduleBlock): number {
    return eventTop(block.startAt);
  }

  protected blockHeight(block: WeekScheduleBlock): number {
    return Math.max(32, eventHeight(block.startAt, block.endAt) - 4);
  }

  protected blockLeft(block: WeekScheduleBlock): string {
    return `calc(${(block.lane / block.laneCount) * 100}% + 5px)`;
  }

  protected blockWidth(block: WeekScheduleBlock): string {
    return `calc(${100 / block.laneCount}% - 10px)`;
  }

  protected slotTop(minutes: number): number {
    return ((minutes - WEEK_START_HOUR * 60) / 60) * HOUR_HEIGHT;
  }

  protected hourLabel(hour: number): string {
    return `${String(hour).padStart(2, '0')}:00`;
  }

  protected slotAriaLabel(day: WeekScheduleDay, minutes: number): string {
    return `Plan ${day.label} ${day.dayNumber} at ${timeLabelFromMinutes(minutes)}`;
  }

  protected formatBlockTime(block: WeekScheduleBlock): string {
    return formatTimeRange(block.startAt, block.endAt);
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

  protected recurrenceShortLabel(recurrence: QuestRecurrence | null | undefined): string {
    return recurrence === 'daily'
      ? 'D'
      : recurrence === 'weekly'
        ? 'W'
        : recurrence === 'monthly'
          ? 'M'
          : '';
  }

  protected hasRecurrence(recurrence: QuestRecurrence | null | undefined): boolean {
    return hasCalendarRecurrence(recurrence);
  }

  protected currentTimeTop(): number {
    return this.slotTop(minutesSinceDayStart(new Date()));
  }

  protected isCurrentWeek(): boolean {
    const todayKey = dateKey(new Date());
    return this.weekDays.some((day) => day.key === todayKey);
  }

  protected folderColor(folderId: number | null | undefined): string {
    return scheduleFolderColor(this.folders, folderId);
  }

  protected folderOptions(): QuestFolder[] {
    return this.folders;
  }

  protected gameOptions(): LibraryGameOption[] {
    return this.games;
  }

  protected selectedQuest(): Quest | null {
    if (!this.draft || this.draft.questId == null) return null;
    return this.quests.find((quest) => quest.id === this.draft!.questId) ?? null;
  }

  protected trackByDay(_: number, day: WeekScheduleDay): string {
    return day.key;
  }

  protected trackByBlock(_: number, block: WeekScheduleBlock): string {
    return block.id;
  }

  private rebuildCalendar(): void {
    this.weekDays = buildWeekDays(this.weekAnchor);
    this.title = weekTitle(this.weekAnchor);
    this.blocksByDay = buildWeeklyScheduleBlocksByDay({
      days: this.weekDays,
      quests: this.quests,
      sessions: this.sessions,
      folders: this.folders,
      groupVisibility: this.groupVisibility,
    });
  }

  private buildOverviewCalendar(): void {
    const calendar = this.planningCalendar.build({
      mode: this.overviewMode,
      anchor: this.overviewAnchor,
      sessions: this.overviewSessions,
      games: this.allGames,
      quests: this.quests,
    });
    this.overviewTitle = calendar.title;
    this.overviewDays = calendar.days;
  }

  private async refreshOverviewCalendar(): Promise<void> {
    const window = overviewSessionWindow(this.overviewMode, this.overviewAnchor);
    if (!sessionWindowContains(this.overviewSessionRange, window)) {
      this.isOverviewLoading = true;
      this.errorMessage = '';
      try {
        const expandedWindow = expandedSessionWindow(window, this.overviewCachePaddingDays);
        const sessions = await firstValueFrom(this.sessionService.list(expandedWindow));
        this.setOverviewSessionCache(expandedWindow, sessions ?? []);
      } catch {
        this.errorMessage = 'Calendar sessions could not be loaded.';
      } finally {
        this.isOverviewLoading = false;
      }
    }

    this.buildOverviewCalendar();
    this.cdr.markForCheck();
  }

  private setOverviewSessionCache(window: SessionWindow, sessions: GamingSession[]): void {
    this.overviewSessionRange = cloneSessionWindow(window);
    this.overviewSessions = sessions;
  }

  private async openProjectedQuestBlock(block: WeekScheduleBlock): Promise<void> {
    const questId = block.sourceId ?? Number(block.id.replace('quest-', ''));
    if (!Number.isFinite(questId)) {
      return;
    }

    const result = await this.materializeQuestOccurrence(
      questId,
      block.occurrenceDate ?? dateKey(new Date(block.startAt)),
      block.startAt,
      block.endAt,
      'Quest occurrence could not be opened.',
    );
    if (!result) {
      return;
    }

    this.applyQuestMutation(result);
    this.openQuestById(result.quest.id);
    this.cdr.markForCheck();
  }

  private async openProjectedOverviewQuest(event: TimelineEvent, day: PlanningCalendarDay): Promise<void> {
    if (!event.startAt || !event.endAt) {
      await this.openPlannerDay(day);
      return;
    }

    const result = await this.materializeQuestOccurrence(
      event.sourceId,
      event.occurrenceDate ?? day.key,
      event.startAt,
      event.endAt,
      'Quest occurrence could not be opened.',
    );
    if (!result) {
      return;
    }

    this.applyQuestMutation(result);
    this.openQuestById(result.quest.id);
    this.cdr.markForCheck();
  }

  private async scheduleProjectedOccurrenceAt(
    payload: Extract<DragPayload, { type: 'questOccurrence' }>,
    day: Date,
    minutes: number,
  ): Promise<void> {
    const start = dateAtMinutes(day, minutes);
    const end = new Date(start);
    end.setMinutes(start.getMinutes() + clampedDuration(minutes, this.durationMinutesFromRange(
      payload.scheduledStartAt,
      payload.scheduledEndAt,
    )));

    const result = await this.materializeQuestOccurrence(
      payload.questId,
      payload.occurrenceDate,
      start.toISOString(),
      end.toISOString(),
      'Quest occurrence could not be moved.',
    );
    if (result) {
      this.applyQuestMutation(result);
      this.cdr.markForCheck();
    }
  }

  private async materializeQuestOccurrence(
    questId: number,
    occurrenceDate: string,
    scheduledStartAt: string,
    scheduledEndAt: string,
    errorMessage: string,
  ): Promise<QuestMutationResult | null> {
    try {
      return await this.questService.materializeOccurrence(questId, {
        occurrenceDate,
        scheduledStartAt,
        scheduledEndAt,
      });
    } catch {
      this.errorMessage = errorMessage;
      this.cdr.markForCheck();
      return null;
    }
  }

  private async scheduleQuestAt(quest: Quest, day: Date, minutes: number): Promise<void> {
    const start = dateAtMinutes(day, minutes);
    const end = new Date(start);
    end.setMinutes(start.getMinutes() + clampedDuration(minutes, questDurationMinutes(quest)));
    const previousQuests = this.quests;
    this.upsertQuest({
      ...quest,
      dueDate: dateKey(start),
      scheduledStartAt: start.toISOString(),
      scheduledEndAt: end.toISOString(),
    });
    try {
      const result = await this.questService.updateQuest(quest.id, {
        dueDate: dateKey(start),
        scheduledStartAt: start.toISOString(),
        scheduledEndAt: end.toISOString(),
        editScope: 'occurrence',
      });
      this.applyQuestMutation(result);
    } catch {
      this.quests = previousQuests;
      this.rebuildCalendar();
      this.buildOverviewCalendar();
      this.errorMessage = 'Quest could not be scheduled.';
    } finally {
      this.cdr.markForCheck();
    }
  }

  private durationMinutesFromRange(startAt: string, endAt: string): number {
    const start = new Date(startAt).getTime();
    const end = new Date(endAt).getTime();
    const minutes = Math.round((end - start) / 60_000);
    return Number.isFinite(minutes) && minutes > 0 ? minutes : 60;
  }

  private async createSessionAt(myGameId: number | null, day: Date, minutes: number): Promise<void> {
    const start = dateAtMinutes(day, minutes);
    const durationMinutes = clampedDuration(minutes, 90);
    try {
      const created = await firstValueFrom(this.sessionService.create({
        myGameId,
        scheduledAt: start.toISOString(),
        durationMinutes,
        completed: false,
        notes: null,
      }));
      this.upsertSession(created);
    } catch {
      this.errorMessage = 'Gaming session could not be planned.';
    } finally {
      this.cdr.markForCheck();
    }
  }

  private async rescheduleSessionAt(session: GamingSession, day: Date, minutes: number): Promise<void> {
    const start = dateAtMinutes(day, minutes);
    const durationMinutes = clampedDuration(minutes, session.durationMinutes);
    const previousSessions = this.sessions;
    const previousOverviewSessions = this.overviewSessions;
    this.upsertSession({
      ...session,
      scheduledAt: start.toISOString(),
      durationMinutes,
    });
    try {
      const updated = await firstValueFrom(this.sessionService.update(session.id, {
        id: session.id,
        myGameId: session.myGameId,
        scheduledAt: start.toISOString(),
        durationMinutes,
        completed: session.completed,
        completedAt: session.completedAt,
        notes: session.notes,
      }));
      this.upsertSession(updated);
    } catch {
      this.sessions = previousSessions;
      this.overviewSessions = previousOverviewSessions;
      this.rebuildCalendar();
      this.buildOverviewCalendar();
      this.errorMessage = 'Gaming session could not be rescheduled.';
    } finally {
      this.cdr.markForCheck();
    }
  }

  private applyQuestMutation(result: QuestMutationResult): void {
    this.upsertQuest(result.quest);
    if (result.spawnedQuest) {
      this.upsertQuest(result.spawnedQuest);
    }
  }

  private upsertQuest(quest: Quest): void {
    const existingIndex = this.quests.findIndex((item) => item.id === quest.id);
    this.quests = existingIndex === -1
      ? [quest, ...this.quests]
      : this.quests.map((item) => item.id === quest.id ? quest : item);
    this.rebuildCalendar();
    this.buildOverviewCalendar();
    this.cdr.markForCheck();
  }

  private removeQuest(questId: number): void {
    this.quests = this.quests.filter((quest) => quest.id !== questId);
    this.rebuildCalendar();
    this.buildOverviewCalendar();
    this.cdr.markForCheck();
  }

  private upsertSession(session: GamingSession): void {
    this.sessions = upsertSessionInWindow(this.sessions, session, weekSessionWindow(this.weekAnchor));
    if (this.overviewSessionRange) {
      this.overviewSessions = upsertSessionInWindow(this.overviewSessions, session, this.overviewSessionRange);
    }
    this.rebuildCalendar();
    this.buildOverviewCalendar();
    this.cdr.markForCheck();
  }

  private removeSession(sessionId: number): void {
    this.sessions = this.sessions.filter((session) => session.id !== sessionId);
    this.overviewSessions = this.overviewSessions.filter((session) => session.id !== sessionId);
    this.rebuildCalendar();
    this.buildOverviewCalendar();
    this.cdr.markForCheck();
  }

  private libraryFilter(): MediaFilter {
    const filter = new MediaFilter();
    filter.Paging.Count = 500;
    return filter;
  }

  private queueCalendarAutoScroll(): void {
    if (this.calendarAutoScrollQueued) {
      return;
    }

    this.calendarAutoScrollQueued = true;
    setTimeout(() => {
      this.calendarAutoScrollQueued = false;
      this.scrollCalendarToHelpfulTime();
    });
  }

  private queueCalendarScrollRestore(scrollTop: number): void {
    setTimeout(() => {
      const scroller = this.calendarScroll?.nativeElement;
      if (!scroller || this.isLoading || this.viewMode !== 'planner') {
        return;
      }

      const maxScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      scroller.scrollTop = Math.min(Math.max(0, scrollTop), maxScrollTop);
    });
  }

  private scrollCalendarToHelpfulTime(): void {
    const scroller = this.calendarScroll?.nativeElement;
    if (!scroller || this.isLoading || this.viewMode !== 'planner') {
      return;
    }

    const targetTop = this.slotTop(this.calendarScrollTargetMinutes());
    const maxScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    scroller.scrollTop = Math.min(Math.max(0, targetTop), maxScrollTop);
  }

  private calendarScrollTargetMinutes(): number {
    const visibleStartMinutes = WEEK_START_HOUR * 60;
    const fallbackStartMinutes = Math.max(visibleStartMinutes, this.defaultCalendarStartMinutes);

    if (!this.isCurrentWeek()) {
      return fallbackStartMinutes;
    }

    const leadMinutes = 90;
    const latestUsefulStart = WEEK_END_HOUR * 60 - SLOT_MINUTES;
    const currentMinutes = minutesSinceDayStart(new Date());
    return Math.min(
      Math.max(fallbackStartMinutes, currentMinutes - leadMinutes),
      latestUsefulStart,
    );
  }

  private resolveTimezoneLabel(): string {
    return new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' })
      .formatToParts(new Date())
      .find((part) => part.type === 'timeZoneName')?.value ?? 'Local';
  }
}
