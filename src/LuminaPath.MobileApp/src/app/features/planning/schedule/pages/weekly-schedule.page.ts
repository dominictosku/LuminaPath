import { WeeklyScheduleDraftService } from '../services/weekly-schedule-draft.service';
import { WeeklyScheduleStore } from '../state/weekly-schedule.store';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, Injector, ViewChild, afterNextRender, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { calendarDay } from 'src/app/shared/utils/date-helpers';
import { IonContent, IonIcon, IonSpinner } from '@ionic/angular/standalone';
import { firstValueFrom } from 'rxjs';

import { QuestBoardService } from '../../../quests/services/quest-board.service';
import type {
  Quest,
  QuestFolder,
  QuestMutationResult,
  QuestRecurrence,
} from '../../../quests/services/quest-board.service';
import { GamingSession, GamingSessionService } from '../../services/gaming-session.service';
import { hasRecurrence as hasCalendarRecurrence } from '../../domain/planning-calendar.helpers';
import { PlanningCalendarService } from '../../services/planning-calendar.service';
import type {
  CalendarMode,
  PlanningCalendarDay,
  TimelineEvent,
} from '../../services/planning-calendar.service';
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
  layoutOverlappingBlocks,
  minutesSinceDayStart,
  shiftWeek,
  startOfWeek,
  timeLabelFromMinutes,
  weekTitle,
} from '../domain/weekly-schedule.helpers';
import {
  buildWeeklyScheduleBlocksByDay,
  folderColor as scheduleFolderColor,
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
  type LibraryGameOption,
  type QuestScheduleDraft,
  type SessionScheduleDraft,
} from '../domain/weekly-schedule.drafts';
import type { DragPayload } from '../domain/weekly-schedule.drag';
import {
  buildSidebarQuestGroups,
  overviewSessionWindow,
  visibleGames as visibleGameOptions,
  weekSessionWindow,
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
  restoreScroll?: { top: number; left: number };
  refresh?: boolean;
};

@Component({
  selector: 'app-weekly-schedule',
  templateUrl: './weekly-schedule.page.html',
  styleUrls: ['./weekly-schedule.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [WeeklyScheduleStore],
  imports: [
    IonContent,
    IonIcon,
    IonSpinner,
    WeeklyScheduleModalsComponent,
    WeeklyScheduleOverviewComponent,
    WeeklyScheduleSidebarComponent,
  ],
})
export class WeeklySchedulePage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly drafts = inject(WeeklyScheduleDraftService);
  private questService = inject(QuestBoardService);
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
  private readonly store = inject(WeeklyScheduleStore);
  protected get isLoading() { return this.store.loading(); }
  protected get isOverviewLoading() { return this.store.overviewLoading(); }
  protected isSaving = false;
  protected viewMode: ScheduleViewMode = 'planner';
  protected overviewMode: CalendarMode = 'week';
  protected overviewAnchor = this.planningCalendar.startOfToday();
  protected overviewTitle = '';
  protected overviewDays: PlanningCalendarDay[] = [];
  protected errorMessage = '';
  protected weekError = '';
  protected overviewError = '';
  protected sidebarOpen = false;
  protected questCount = 0;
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

  private readonly defaultCalendarStartMinutes = 6 * 60;
  private focusDay = new Date();
  private linkedSessionId: number | null = null;
  private active = false;
  protected blocksByDay = new Map<string, WeekScheduleBlock[]>();

  @ViewChild('calendarScroll') private calendarScroll?: ElementRef<HTMLElement>;

  constructor() {
    // An in-page reminder changes only the query string, so Ionic doesn't
    // call ionViewWillEnter again.
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      if (!this.active) return;
      if (this.readSessionLink(params)) {
        void this.load({ autoScrollCalendar: true, refresh: true });
      } else if (this.linkedSessionId !== null) {
        this.linkedSessionId = null;
        this.closeSessionDraft();
        this.cdr.markForCheck();
      }
    });
  }

  private readSessionLink(params: ParamMap): boolean {
    const id = Number(params.get('sessionId'));
    const date = params.get('date') ?? '';
    const day = calendarDay(date);
    if (!Number.isSafeInteger(id) || id <= 0 || dateKey(day) !== date) return false;
    this.linkedSessionId = id;
    this.viewMode = 'planner';
    this.focusDay = day;
    this.weekAnchor = startOfWeek(day);
    this.groupVisibility.sessions = true;
    return true;
  }

  async ionViewWillEnter(): Promise<void> {
    this.active = true;
    this.readSessionLink(this.route.snapshot.queryParamMap);
    await this.load({ autoScrollCalendar: true, refresh: true });
  }

  ionViewWillLeave(): void {
    this.active = false;
    this.linkedSessionId = null;
    this.closeSlotActions();
    this.closeDraft();
    this.closeSessionDraft();
    this.clearSelection();
    this.drag.endDrag();
  }

  protected retryLoad(): void {
    void this.load({ autoScrollCalendar: true, refresh: true });
  }

  protected async load(options: ScheduleLoadOptions = {}): Promise<void> {
    this.errorMessage = '';
    this.weekError = '';
    this.title = weekTitle(this.weekAnchor);
    if (options.refresh) {
      this.store.invalidateOverview();
      if (this.viewMode === 'overview') void this.refreshOverviewCalendar();
    }
    try {
      if (!await this.store.loadWeek(weekSessionWindow(this.weekAnchor), options.refresh)) return;
      this.rebuildCalendar();
      if (this.viewMode === 'overview') this.buildOverviewCalendar();
      if (this.linkedSessionId !== null && this.active) {
        const session = this.store.sessions().find(item => item.id === this.linkedSessionId);
        if (session) {
          this.focusDay = new Date(session.scheduledAt);
          this.openSessionById(session.id);
        } else {
          this.errorMessage = 'This session is no longer scheduled for that week.';
          this.sessionService.invalidate();
          this.clearSessionLink();
        }
      }
      if (options.restoreScroll) this.queueCalendarScroll(options.restoreScroll);
      if (options.autoScrollCalendar) this.queueCalendarScroll();
    } catch {
      this.weekError = 'Weekly schedule could not be loaded.';
    } finally {
      this.cdr.markForCheck();
    }
  }

  protected async shift(direction: -1 | 1): Promise<void> {
    const scroll = this.calendarScroll?.nativeElement;
    this.weekAnchor = shiftWeek(this.weekAnchor, direction);
    this.focusDay = this.weekAnchor;
    await this.load({ restoreScroll: { top: scroll?.scrollTop ?? 0, left: scroll?.scrollLeft ?? 0 } });
  }

  protected async today(): Promise<void> {
    this.focusDay = new Date();
    this.weekAnchor = startOfWeek(this.focusDay);
    await this.load({ autoScrollCalendar: true });
  }

  protected async setViewMode(mode: ScheduleViewMode): Promise<void> {
    if (this.viewMode === mode) {
      return;
    }

    this.viewMode = mode;
    this.errorMessage = '';
    if (mode === 'planner') {
      await this.showPlannerDate(this.overviewAnchor);
    } else {
      this.overviewAnchor = this.focusDay;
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
    await this.showPlannerDate(day.date);
  }

  private async showPlannerDate(date: Date): Promise<void> {
    this.focusDay = date;
    const nextAnchor = startOfWeek(date);
    const sameWeek = dateKey(nextAnchor) === dateKey(startOfWeek(this.weekAnchor));
    this.weekAnchor = nextAnchor;
    if (sameWeek && !this.weekError && !this.isLoading) {
      this.rebuildCalendar();
      this.queueCalendarScroll();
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

    if (event.kind === 'release') {
      void this.router.navigate(['/library'], { queryParams: { mediaKind: 'games', mediaId: event.sourceId } });
    }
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
        count: this.questCount,
        color: '#7c3aed',
        icon: 'sparkles-outline',
      },
      {
        id: 'sessions',
        label: 'Gaming sessions',
        count: this.store.sessions().length,
        color: '#06b6d4',
        icon: 'game-controller-outline',
      },
    ];
  }

  protected sidebarQuestGroups(): SidebarQuestGroup[] {
    return buildSidebarQuestGroups(this.store.quests(), this.store.folders(), this.questSearch);
  }

  protected visibleGames(): LibraryGameOption[] {
    return visibleGameOptions(this.store.games(), this.gameSearch);
  }

  protected blocksForDay(day: WeekScheduleDay): WeekScheduleBlock[] {
    return this.blocksByDay.get(day.key) ?? [];
  }

  protected openCreateQuest(day: WeekScheduleDay, minutes: number): void {
    const selectedGame = this.pendingGameId == null
      ? null
      : this.store.games().find((game) => game.myGameId === this.pendingGameId) ?? null;

    this.draft = createQuestDraftForSlot(day, minutes, selectedGame);
    this.sessionDraft = null;
    this.slotActionDraft = null;
    this.draftError = '';
  }

  protected openSlotActions(day: WeekScheduleDay, minutes: number): void {
    this.errorMessage = '';
    const selectedQuest = this.pendingQuestId == null
      ? null
      : this.store.quests().find((quest) => quest.id === this.pendingQuestId) ?? null;
    const selectedGame = this.pendingGameId == null
      ? null
      : this.store.games().find((game) => game.myGameId === this.pendingGameId) ?? null;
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
    this.clearSessionLink();
  }

  private clearSessionLink(): void {
    if (!this.linkedSessionId) return;
    this.linkedSessionId = null;
    void this.router.navigate([], {
      relativeTo: this.route, queryParams: { sessionId: null, date: null },
      queryParamsHandling: 'merge', replaceUrl: true,
    });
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
      const result = await this.drafts.saveQuest(this.draft, range);
      if (result) {
        if (this.draft?.mode === 'create') {
          this.clearSelection();
          this.groupVisibility.quests = true;
        }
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
    const id = this.draft.questId;
    this.isSaving = true;
    try {
      await this.questService.deleteQuest(id);
      this.removeQuest(id);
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
    const quest = this.store.quests().find((item) => item.id === this.draft!.questId);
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

  protected async openBlock(event: Event, block: WeekScheduleBlock): Promise<void> {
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
    const quest = this.store.quests().find((item) => item.id === questId);
    if (!quest) return;

    this.draft = editQuestDraftForQuest(quest, {
      defaultStartMinutes: this.defaultCalendarStartMinutes,
    });
    this.sessionDraft = null;
    this.slotActionDraft = null;
    this.draftError = '';
  }

  protected openSessionById(sessionId: number): void {
    const session = this.store.sessions().find((item) => item.id === sessionId)
      ?? this.store.overviewSessions().find((item) => item.id === sessionId);
    if (!session) return;

    this.sessionDraft = sessionDraftForSession(session);
    this.draft = null;
    this.slotActionDraft = null;
    this.sessionDraftError = '';
  }

  protected async saveSessionDraft(toggleComplete = false): Promise<void> {
    if (!this.sessionDraft || this.isSaving) return;
    const draft = { ...this.sessionDraft };
    if (toggleComplete) draft.completed = !draft.completed;

    const scheduledAt = combineDateTime(draft.scheduledDate, draft.startTime);
    if (!scheduledAt || !Number.isInteger(draft.durationMinutes) || draft.durationMinutes <= 0) {
      this.sessionDraftError = 'Enter a valid date, time and a duration in whole minutes.';
      return;
    }

    const session = this.store.sessions().find((item) => item.id === draft.sessionId)
      ?? this.store.overviewSessions().find((item) => item.id === draft.sessionId);
    if (!session) {
      this.sessionDraftError = 'This session is no longer on the schedule.';
      return;
    }

    this.isSaving = true;
    this.sessionDraftError = '';
    try {
      const updated = await this.drafts.saveSession(session, draft, scheduledAt);
      this.upsertSession(updated);
      this.closeSessionDraft();
    } catch (error) {
      if (isMissing(error)) {
        this.removeSession(session.id);
        this.closeSessionDraft();
        this.errorMessage = 'This session is no longer on the schedule.';
      } else {
        this.sessionDraftError = 'Gaming session could not be saved.';
      }
    } finally {
      this.isSaving = false;
      this.cdr.markForCheck();
    }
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
    this.sidebarOpen = false;
    this.pendingGameId = this.pendingGameId === game.myGameId ? null : game.myGameId;
    if (this.pendingGameId !== null) {
      this.pendingQuestId = null;
    }
  }

  protected selectQuestForNextSlot(quest: Quest): void {
    this.sidebarOpen = false;
    this.pendingQuestId = this.pendingQuestId === quest.id ? null : quest.id;
    if (this.pendingQuestId !== null) {
      this.pendingGameId = null;
    }
  }

  protected get selectedName(): string | undefined {
    if (this.pendingGameId !== null) return this.store.games().find(item => item.myGameId === this.pendingGameId)?.gameName;
    if (this.pendingQuestId !== null) return this.store.quests().find(item => item.id === this.pendingQuestId)?.title;
    return undefined;
  }

  protected clearSelection(): void {
    this.pendingQuestId = this.pendingGameId = null;
  }

  protected dragQuest(event: DragEvent, quest: Quest): void {
    this.drag.dragQuest(event, quest, this.folderColor(quest.folderId));
  }

  protected async dropOnSlot(event: DragEvent, day: WeekScheduleDay, minutes: number): Promise<void> {
    const payload = this.drag.extractDropPayload(event);
    if (!payload) return;

    if (payload.type === 'quest') {
      const quest = this.store.quests().find((item) => item.id === payload.questId);
      if (!quest) return;
      await this.scheduleQuestAt(quest, day.date, minutes);
      return;
    }

    if (payload.type === 'questOccurrence') {
      await this.scheduleProjectedOccurrenceAt(payload, day.date, minutes);
      return;
    }

    if (payload.type === 'session') {
      const session = this.store.sessions().find((item) => item.id === payload.sessionId);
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
    return scheduleFolderColor(this.store.folders(), folderId);
  }

  protected folderOptions(): QuestFolder[] {
    return this.store.folders();
  }

  protected gameOptions(): LibraryGameOption[] {
    return this.store.games();
  }

  protected selectedQuest(): Quest | null {
    if (!this.draft || this.draft.questId == null) return null;
    return this.store.quests().find((quest) => quest.id === this.draft!.questId) ?? null;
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
    const blocks = buildWeeklyScheduleBlocksByDay({
      days: this.weekDays,
      quests: this.store.quests(),
      sessions: this.store.sessions(),
      folders: this.store.folders(),
      groupVisibility: { quests: true, sessions: this.groupVisibility.sessions },
    });
    this.questCount = 0;
    for (const [day, entries] of blocks) {
      this.questCount += entries.filter(item => item.kind === 'quest').length;
      if (!this.groupVisibility.quests) blocks.set(day, layoutOverlappingBlocks(entries.filter(item => item.kind === 'session')));
    }
    this.blocksByDay = blocks;
  }

  private buildOverviewCalendar(): void {
    const calendar = this.planningCalendar.build({
      mode: this.overviewMode,
      anchor: this.overviewAnchor,
      sessions: this.store.overviewSessions(),
      games: this.store.releases(),
      quests: this.store.quests(),
    });
    this.overviewTitle = calendar.title;
    this.overviewDays = calendar.days;
  }

  private async refreshOverviewCalendar(refresh = false): Promise<void> {
    this.overviewError = '';
    try {
      const range = overviewSessionWindow(this.overviewMode, this.overviewAnchor);
      if (await this.store.loadOverview(range, refresh)) this.buildOverviewCalendar();
    } catch {
      this.overviewError = 'Calendar overview could not be loaded.';
    } finally {
      this.cdr.markForCheck();
    }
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
    this.errorMessage = '';
    const start = dateAtMinutes(day, minutes);
    const end = new Date(start);
    end.setMinutes(start.getMinutes() + clampedDuration(minutes, questDurationMinutes(quest)));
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
      if (this.pendingQuestId === quest.id) this.pendingQuestId = null;
      this.groupVisibility.quests = true;
      this.applyQuestMutation(result);
    } catch {
      this.store.upsertQuest(quest);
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
    this.errorMessage = '';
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
      if (this.pendingGameId === myGameId) this.pendingGameId = null;
      this.groupVisibility.sessions = true;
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
    } catch (error) {
      if (isMissing(error)) {
        this.removeSession(session.id);
        this.errorMessage = 'This session is no longer on the schedule.';
      } else {
        this.upsertSession(session);
        this.errorMessage = 'Gaming session could not be rescheduled.';
      }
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
    this.store.upsertQuest(quest);
    this.refreshViews();
  }

  private removeQuest(questId: number): void {
    if (this.pendingQuestId === questId) this.pendingQuestId = null;
    this.store.removeQuest(questId);
    this.refreshViews();
  }

  private upsertSession(session: GamingSession): void {
    this.store.upsertSession(session, weekSessionWindow(this.weekAnchor));
    this.refreshViews();
  }

  private removeSession(sessionId: number): void {
    this.store.removeSession(sessionId);
    this.refreshViews();
  }

  private refreshViews(): void {
    this.rebuildCalendar();
    if (this.viewMode === 'overview') this.buildOverviewCalendar();
    this.cdr.markForCheck();
  }

  /** A load swaps the grid for a spinner. Wait for the new columns to exist
   * before restoring the viewport or centring a selected day. */
  private queueCalendarScroll(restore?: { top: number; left: number }): void {
    afterNextRender(() => {
      const scroller = this.calendarScroll?.nativeElement;
      if (!scroller || this.isLoading || this.viewMode !== 'planner') return;
      if (restore) {
        scroller.scrollTop = restore.top;
        scroller.scrollLeft = restore.left;
        return;
      }

      const index = this.weekDays.findIndex(day => day.key === dateKey(this.focusDay));
      const gutter = scroller.querySelector<HTMLElement>('.time-gutter')?.offsetWidth ?? 0;
      const dayWidth = (scroller.scrollWidth - gutter) / this.weekDays.length;
      scroller.scrollLeft = Math.max(0, (index + .5) * dayWidth - (scroller.clientWidth - gutter) / 2);
      const minutes = this.linkedSessionId
        ? Math.max(0, minutesSinceDayStart(this.focusDay) - 60)
        : this.calendarScrollTargetMinutes();
      scroller.scrollTop = this.slotTop(minutes);
    }, { injector: this.injector });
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
      Math.max(visibleStartMinutes, currentMinutes - leadMinutes),
      latestUsefulStart,
    );
  }

  private resolveTimezoneLabel(): string {
    return new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' })
      .formatToParts(new Date())
      .find((part) => part.type === 'timeZoneName')?.value ?? 'Local';
  }
}

function isMissing(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'status' in error && error.status === 404;
}
