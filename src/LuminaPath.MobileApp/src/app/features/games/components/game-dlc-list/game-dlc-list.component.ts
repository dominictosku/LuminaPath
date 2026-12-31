import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AlertController, IonIcon } from '@ionic/angular/standalone';
import { firstValueFrom } from 'rxjs';
import { LibraryCreateDialogComponent } from 'src/app/media/components/library-create-dialog/library-create-dialog.component';
import { emptyCreateForm } from 'src/app/media/components/library-create-dialog/library-create-dialog.model';
import { GameStatus, gameStatusLabel } from 'src/app/media/models/library-status.model';
import { MediaLibraryViewService } from 'src/app/media/services/media-library-view.service';
import { MEDIA_MODE_OPTIONS } from 'src/app/shared/services/media-mode.service';
import { extractErrorMessage } from 'src/app/shared/utils/extract-error';
import { formatShortDate } from 'src/app/shared/utils/format';
import { mediaImageUrl } from 'src/app/shared/utils/media-url';
import { buildGamePost } from 'src/app/media/domain/game-catalog';
import { buildLibraryUpdate } from '../../domain/my-game-details.helpers';
import { GameSummary } from 'src/app/media/models/games.model';
import { GameService } from 'src/app/media/services/game.service';
import { MyGameService } from 'src/app/media/services/my-game.service';
import { GamePickerComponent } from 'src/app/media/components/game-picker/game-picker.component';

@Component({
  selector: 'app-game-dlc-list',
  templateUrl: './game-dlc-list.component.html',
  styleUrl: './game-dlc-list.component.scss',
  imports: [RouterLink, IonIcon, GamePickerComponent, LibraryCreateDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GameDlcListComponent {
  private readonly games = inject(GameService);
  private readonly myGames = inject(MyGameService);
  private readonly alerts = inject(AlertController);

  readonly game = input.required<GameSummary>();
  readonly dlcs = input.required<GameSummary[]>();
  readonly canEdit = input(false);
  readonly changed = output<{ parentId: number; childId: number }>();
  readonly manageable = computed(() => this.canEdit() && !this.game().parentGameId);
  readonly mode = MEDIA_MODE_OPTIONS.find(option => option.id === 'games')!;
  readonly statuses = inject(MediaLibraryViewService).statusOptions(this.mode);
  readonly gameStatus = GameStatus;
  readonly statusLabel = gameStatusLabel;
  readonly release = formatShortDate;
  readonly imageUrl = mediaImageUrl;

  readonly adding = signal(false);
  readonly linking = signal(false);
  readonly creating = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  readonly form = signal(emptyCreateForm());

  toggleAdd(): void {
    this.adding.update(open => !open);
    this.linking.set(false);
    this.error.set('');
    this.message.set('');
  }

  openCreate(): void {
    if (!this.manageable() || this.saving()) return;
    const { id, name } = this.game();
    this.form.set({ ...emptyCreateForm(), parentGame: { id, name } });
    this.error.set('');
    this.creating.set(true);
  }

  closeCreate(): void {
    if (this.saving()) return;
    this.creating.set(false);
    this.error.set('');
    const preview = this.form().coverPreviewUrl;
    if (preview) URL.revokeObjectURL(preview);
  }

  async createDlc(): Promise<void> {
    const draft = this.form();
    const parentId = this.game().id;
    const name = draft.name.trim();
    if (!name || !this.manageable() || draft.parentGame?.id !== parentId || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const created = await firstValueFrom(this.games.post(buildGamePost(name, draft)));
      let message = name + ' was created.';
      if (draft.createLibraryEntry) {
        try {
          await firstValueFrom(this.myGames.addToLibrary(created.id, buildLibraryUpdate(draft.libraryEntry)));
        } catch {
          // The catalog write succeeded. Retrying the whole form would create a duplicate.
          message = name + ' was created. Open its details to retry adding it to your library.';
        }
      }
      this.creating.set(false);
      this.finish(parentId, created.id, message);
    } catch (error) {
      this.error.set(extractErrorMessage(error, 'DLC could not be created.'));
    } finally {
      this.saving.set(false);
    }
  }

  async confirmChange(dlc: GameSummary, link: boolean): Promise<void> {
    if (!this.manageable() || this.saving()) return;
    const parent = this.game();
    if (dlc.id === parent.id || (link ? !!dlc.parentGameId : !this.dlcs().some(d => d.id === dlc.id))) return;
    const alert = await this.alerts.create({
      header: link ? 'Link as DLC?' : 'Unlink DLC?',
      subHeader: dlc.name,
      message: link
        ? 'This game will appear under ' + parent.name + ' instead of in the main game list. Everyone’s progress will be kept.'
        : 'This will return the game to the main catalog and keep everyone’s progress.',
      cssClass: 'media-confirm-alert',
      buttons: [{ text: 'Cancel', role: 'cancel' }, { text: link ? 'Link DLC' : 'Unlink', role: 'confirm' }],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role !== 'confirm' || !this.manageable() || this.game().id !== parent.id || this.saving()) return;

    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await firstValueFrom(this.games.setParent(dlc.id, link ? null : parent.id, link ? parent.id : null));
      this.finish(parent.id, dlc.id, dlc.name + (link ? ' was linked.' : ' was unlinked.'));
    } catch (error) {
      this.error.set(extractErrorMessage(error, 'The DLC link could not be updated.'));
    } finally {
      this.saving.set(false);
    }
  }

  private finish(parentId: number, childId: number, message: string): void {
    this.adding.set(false);
    this.linking.set(false);
    this.message.set(message);
    this.changed.emit({ parentId, childId });
  }
}
