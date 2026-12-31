import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject } from '@angular/core';
import { AlertController } from '@ionic/angular/standalone';

import { ModalMode, SKILL_COLOR_OPTIONS, SKILL_ICON_OPTIONS, SkillForm } from '../../models/quest-board-view.model';
import { QuestSkill } from '../../services/quest-board.service';
import { QuestBoardStore } from '../../state/quest-board.store';
import { SkillsListComponent } from '../../components/skills-list/skills-list.component';
import { SkillModalComponent } from '../../components/skill-modal/skill-modal.component';

/**
 * "Skills" mode: the skill list with inline train/unlock and the add/edit
 * skill (and node) modal. Modal form state is local; skill persistence flows
 * through {@link QuestBoardStore}.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-quest-skills-view',
  templateUrl: './quest-skills-view.component.html',
  imports: [SkillsListComponent, SkillModalComponent],
})
export class QuestSkillsViewComponent {
  protected readonly store = inject(QuestBoardStore);
  private readonly alerts = inject(AlertController);
  private readonly cdr = inject(ChangeDetectorRef);

  protected readonly skillIconOptions = [...SKILL_ICON_OPTIONS];
  protected readonly skillColorOptions = [...SKILL_COLOR_OPTIONS];

  protected modalMode: ModalMode = null;
  protected newSkill: SkillForm = this.emptySkillForm();
  protected newNodeName = '';
  protected editingSkillId: number | null = null;
  protected selectedSkillId: number | null = null;

  protected readonly activeLinkedQuestCountFn = (skill: QuestSkill) => this.store.activeLinkedQuestCount(skill);
  protected readonly linkedQuestCountFn = (skill: QuestSkill) => this.store.linkedQuestCount(skill);

  openSkillModal(): void {
    this.newSkill = this.emptySkillForm();
    this.editingSkillId = null;
    this.modalMode = 'skill';
  }

  openEditSkillModal(skill: QuestSkill): void {
    this.newSkill = { name: skill.name, icon: skill.icon, color: skill.color };
    this.editingSkillId = skill.id;
    this.modalMode = 'skill';
  }

  openNodeModal(skill: QuestSkill): void {
    this.selectedSkillId = skill.id;
    this.newNodeName = '';
    this.modalMode = 'node';
  }

  closeModal(): void {
    if (this.store.savingSkills()) return;
    this.modalMode = null;
    this.selectedSkillId = null;
    this.editingSkillId = null;
    this.newNodeName = '';
  }

  async saveSkill(): Promise<void> {
    if (!this.newSkill.name.trim()) return;
    if (await this.store.saveSkill(this.newSkill, this.editingSkillId)) this.closeModal();
    this.cdr.markForCheck();
  }

  async addNode(): Promise<void> {
    if (this.selectedSkillId == null || !this.newNodeName.trim()) return;
    if (await this.store.addNode(this.selectedSkillId, this.newNodeName)) this.closeModal();
    this.cdr.markForCheck();
  }

  async confirmDeleteSkill(skill: QuestSkill): Promise<void> {
    if (this.store.savingSkills()) return;
    const linkedCount = this.store.linkedQuestCount(skill);
    const message = linkedCount > 0
      ? `Delete "${skill.name}"? ${linkedCount} linked ${linkedCount === 1 ? 'quest' : 'quests'} will be unlinked (not deleted).`
      : `Delete "${skill.name}" and its milestones?`;
    const alert = await this.alerts.create({
      header: 'Delete skill',
      message,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Delete',
          role: 'destructive',
          handler: () => {
            void this.store.deleteSkill(skill.id);
          },
        },
      ],
    });
    await alert.present();
  }

  private emptySkillForm(): SkillForm {
    return { name: '', icon: 'code-slash-outline', color: '#2563eb' };
  }
}
