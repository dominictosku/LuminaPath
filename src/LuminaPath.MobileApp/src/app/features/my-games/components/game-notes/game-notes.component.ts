import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonButton, IonIcon } from '@ionic/angular/standalone';
import { EmptyStateComponent } from 'src/app/shared/components/empty-state/empty-state.component';
import { renderMarkdown } from 'src/app/shared/utils/markdown';

@Component({
  selector: 'app-game-notes',
  templateUrl: './game-notes.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonButton, IonIcon, EmptyStateComponent],
})
export class GameNotesComponent {
  @Input({ required: true }) isInLibrary = false;
  @Input() personalNotes: string | null = null;
  @Input() isSaving = false;
  @Output() readonly save = new EventEmitter<string | null>();

  isEditing = false;
  notesDraft = '';

  private lastRenderedSource = '';
  private lastRenderedHtml = '';

  get displayedNotes(): string {
    return (this.personalNotes ?? '').trim();
  }

  get hasPersonalNotes(): boolean {
    return this.displayedNotes.length > 0;
  }

  get renderedPersonalNotes(): string {
    return this.renderMarkdown(this.displayedNotes);
  }

  startEditing(): void {
    this.notesDraft = this.displayedNotes;
    this.isEditing = true;
  }

  cancelEditing(): void {
    this.notesDraft = '';
    this.isEditing = false;
  }

  submit(): void {
    if (this.isSaving) return;
    const normalized = this.normalize(this.notesDraft);
    this.save.emit(normalized);
  }

  /** Called by the parent after a successful save to close the editor. */
  resetEditor(): void {
    this.notesDraft = '';
    this.isEditing = false;
  }

  renderMarkdown(markdown: string): string {
    if (markdown === this.lastRenderedSource) {
      return this.lastRenderedHtml;
    }
    this.lastRenderedSource = markdown;
    this.lastRenderedHtml = renderMarkdown(markdown);
    return this.lastRenderedHtml;
  }

  private normalize(value: string): string | null {
    const normalized = value.replace(/\r\n/g, '\n').trim();
    return normalized.length ? normalized : null;
  }
}
