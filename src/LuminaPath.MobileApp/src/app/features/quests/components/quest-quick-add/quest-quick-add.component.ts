import { ChangeDetectionStrategy, ChangeDetectorRef, Component, effect, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonButton, IonIcon } from '@ionic/angular/standalone';

import { QuestFolder, QuestPriority, QuestRecurrence, QuestSkill, QuestType } from '../../services/quest-board.service';
import { QuestFilter } from '../../domain/quest-sections.builder';

export type QuestQuickAddSubmit = {
  title: string;
  type: QuestType;
  priority: QuestPriority;
  recurrence: QuestRecurrence;
  dueDate: string | null;
  myGameId: number | null;
  skillId: number | null;
  folderId?: number | null;
};

/** Drop-in field values pushed from the parent (e.g. "Start a quest for this
 *  skill node" pre-fills title/due/skill on the quick-add row). Every property
 *  is optional — only the keys present are applied. Pass a *new* object each
 *  time you want the preset to take effect; the child watches by reference. */
export type QuestQuickAddPreset = {
  title?: string;
  dueDate?: string | null;
  skillId?: number | null;
  myGameId?: number | null;
  folderId?: number | null;
  advancedOpen?: boolean;
};

type LibraryGame = { myGameId: number; gameName: string };
type TypeOption = { value: QuestType; label: string; icon: string };
type PriorityOption = { value: QuestPriority; label: string; weight: number };
type RecurrenceOption = { value: QuestRecurrence; label: string };
type QuickPreset = 'none' | 'today' | 'tomorrow';

/**
 * Quick-capture row at the top of the quest board: a title input, day-presets,
 * and an "advanced" tray for type/priority/recurrence/game/skill. Form state
 * lives here; the parent receives a single `submit` event with the snapshot.
 */
@Component({
  selector: 'app-quest-quick-add',
  templateUrl: './quest-quick-add.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonButton, IonIcon],
})
export class QuestQuickAddComponent {
  private readonly cdr = inject(ChangeDetectorRef);

  readonly typeOptions = input<TypeOption[]>([]);
  readonly priorityOptions = input<PriorityOption[]>([]);
  readonly recurrenceOptions = input<RecurrenceOption[]>([]);
  readonly library = input<LibraryGame[]>([]);
  readonly skills = input<QuestSkill[]>([]);
  readonly folders = input<readonly QuestFolder[]>([]);
  readonly activeFilter = input<QuestFilter>('today');
  /** Parent-driven pre-fill. Pass a new reference to apply (see type docs). */
  readonly preset = input<QuestQuickAddPreset | null>(null);
  readonly pending = input(false);

  // Form state two-way bound so the parent can persist preferences across sessions.
  readonly quickAddType = model<QuestType>('sub');
  readonly quickAddPriority = model<QuestPriority>('medium');
  readonly quickAddRecurrence = model<QuestRecurrence>('none');

  readonly submitQuest = output<QuestQuickAddSubmit>();

  quickAddTitle = '';
  quickAddDue: string | null = null;
  quickAddGameId: number | null = null;
  quickAddSkillId: number | null = null;
  quickAddFolderId: number | null = null;
  quickAddAdvancedOpen = false;

  constructor() {
    // Keep the default due preset aligned with the active lane so newly
    // captured quests land where the user is currently looking.
    effect(() => {
      const filter = this.activeFilter();
      if (filter === 'today') this.setDuePreset('today');
      else if (filter === 'upcoming') this.setDuePreset('tomorrow');
      else if (filter === 'inbox') this.setDuePreset('none');
      this.cdr.markForCheck();
    });

    // Apply parent presets as they arrive. We only touch the keys the parent
    // actually specified so individual presets can target a subset (e.g. only
    // title + skill from the skills "Quest" button).
    effect(() => {
      const preset = this.preset();
      if (!preset) return;
      if (preset.title !== undefined) this.quickAddTitle = preset.title;
      if (preset.dueDate !== undefined) this.quickAddDue = preset.dueDate;
      if (preset.skillId !== undefined) this.quickAddSkillId = preset.skillId;
      if (preset.myGameId !== undefined) this.quickAddGameId = preset.myGameId;
      if (preset.folderId !== undefined) this.quickAddFolderId = preset.folderId;
      if (preset.advancedOpen !== undefined) this.quickAddAdvancedOpen = preset.advancedOpen;
      this.cdr.markForCheck();
    });
  }

  submit(): void {
    const title = this.quickAddTitle.trim();
    if (!title || this.pending()) return;

    this.submitQuest.emit({
      title,
      type: this.quickAddType(),
      priority: this.quickAddPriority(),
      recurrence: this.quickAddRecurrence(),
      dueDate: this.quickAddDue || null,
      myGameId: this.quickAddGameId,
      skillId: this.quickAddSkillId,
      folderId: this.quickAddFolderId,
    });

    this.quickAddTitle = '';
  }

  setDuePreset(preset: QuickPreset): void {
    if (preset === 'none') {
      this.quickAddDue = null;
      return;
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (preset === 'tomorrow') today.setDate(today.getDate() + 1);
    this.quickAddDue = this.toISODate(today);
  }

  isDuePreset(preset: QuickPreset): boolean {
    if (preset === 'none') return this.quickAddDue === null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (preset === 'tomorrow') today.setDate(today.getDate() + 1);
    return this.quickAddDue === this.toISODate(today);
  }

  toggleAdvanced(): void {
    this.quickAddAdvancedOpen = !this.quickAddAdvancedOpen;
  }

  trackByLibrary(_: number, game: LibraryGame): number {
    return game.myGameId;
  }

  trackBySkill(_: number, skill: QuestSkill): number {
    return skill.id;
  }

  trackByFolder(_: number, folder: QuestFolder): number {
    return folder.id;
  }

  private toISODate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}
