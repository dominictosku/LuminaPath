import { DestroyRef, inject, signal } from '@angular/core';
import { ActionSheetController, AlertController, ToastController } from '@ionic/angular/standalone';
import { Observable, firstValueFrom } from 'rxjs';
import { SessionScope } from 'src/app/core/auth/services/session-scope.service';
import { MediaModeOption } from 'src/app/shared/services/media-mode.service';
import { capitalize } from 'src/app/shared/utils/format';
import { extractErrorMessage } from 'src/app/shared/utils/extract-error';
import { MediaStore } from '../state/media.store';
import {
  CreateMediaForm,
  emptyCreateForm,
} from '../components/library-create-dialog/library-create-dialog.model';

interface MediaDetailConfig<TEntity> {
  mode: MediaModeOption;
  entity: () => TEntity | null;
  libraryEntryId: () => number | null;
  removeEntry: (entryId: number) => Observable<unknown>;
  removeMessage: string;
  canEdit: () => boolean;
  toForm: (entity: TEntity) => CreateMediaForm;
  saveEdit: (entity: TEntity, name: string, form: CreateMediaForm) => Observable<unknown>;
  deleteEntity: (entity: TEntity) => Observable<unknown>;
  deleteWarning?: (entity: TEntity) => string;
  parentId?: (entity: TEntity) => number | null;
  childIds?: (entity: TEntity) => number[];
  reload: (entity: TEntity) => Promise<void>;
  close: () => void;
}

type Removal = { scope: 'catalog' } | { scope: 'library'; entryId: number };

/** One instance per detail view. The host owns navigation, including modal dismissal. */
export class MediaDetailController<TEntity extends { id: number; name: string }> {
  private readonly alerts = inject(AlertController);
  private readonly sheets = inject(ActionSheetController);
  private readonly toasts = inject(ToastController);
  private readonly mediaStore = inject(MediaStore);
  private readonly session = inject(SessionScope);
  private readonly destroyRef = inject(DestroyRef);
  private readonly owner = this.session.owner();
  private readonly isEditDialogOpenSignal = signal(false);
  private readonly isSavingCatalogEditSignal = signal(false);
  private readonly editErrorMessageSignal = signal('');
  private readonly editFormSignal = signal<CreateMediaForm>(emptyCreateForm());

  readonly pending = signal('');
  readonly error = signal('');
  get busy(): boolean { return this.isSavingCatalogEdit || !!this.pending(); }

  get isEditDialogOpen(): boolean { return this.isEditDialogOpenSignal(); }
  set isEditDialogOpen(value: boolean) { this.isEditDialogOpenSignal.set(value); }

  get isSavingCatalogEdit(): boolean { return this.isSavingCatalogEditSignal(); }
  set isSavingCatalogEdit(value: boolean) { this.isSavingCatalogEditSignal.set(value); }

  get editErrorMessage(): string { return this.editErrorMessageSignal(); }
  set editErrorMessage(value: string) { this.editErrorMessageSignal.set(value); }

  get editForm(): CreateMediaForm { return this.editFormSignal(); }
  set editForm(value: CreateMediaForm) { this.editFormSignal.set(value); }

  constructor(private readonly config: MediaDetailConfig<TEntity>) {}

  private current(entity: TEntity): boolean {
    return !this.destroyRef.destroyed && this.owner === this.session.owner()
      && this.config.entity()?.id === entity.id;
  }

  async updateLibrary(request: () => Observable<unknown>, fallback: string): Promise<void> {
    const entity = this.config.entity();
    if (!entity || !this.current(entity) || this.busy) return;
    this.error.set('');
    this.pending.set('Saving changes…');
    try {
      await firstValueFrom(request());
      if (this.owner !== this.session.owner()) return;
      // If the reader already left, the detail GET can no longer patch the list.
      this.mediaStore.libraryEntryChanged(this.config.mode.id, entity.id, this.config.parentId?.(entity), !this.current(entity));
      if (this.current(entity)) await this.config.reload(entity);
    } catch (error) {
      if (this.current(entity)) this.error.set(extractErrorMessage(error, fallback));
    } finally {
      this.pending.set('');
    }
  }

  openEditDialog(): void {
    const entity = this.config.entity();
    if (!this.config.canEdit() || !entity || this.busy) return;
    this.error.set('');
    this.editErrorMessage = '';
    this.editForm = this.config.toForm(entity);
    this.isEditDialogOpen = true;
  }

  closeEditDialog(): void {
    if (this.isSavingCatalogEdit) return;
    this.isEditDialogOpen = false;
  }

  async submitCatalogEdit(): Promise<void> {
    const entity = this.config.entity();
    if (!this.config.canEdit() || !entity || this.busy) return;
    const name = this.editForm.name.trim();
    if (!name) {
      this.editErrorMessage = 'Title is required.';
      return;
    }

    this.isSavingCatalogEdit = true;
    this.editErrorMessage = '';
    try {
      await firstValueFrom(this.config.saveEdit(entity, name, this.editForm));
    } catch (error) {
      this.editErrorMessage = extractErrorMessage(
        error,
        `${capitalize(this.config.mode.singular)} could not be updated.`,
      );
      return;
    } finally {
      this.isSavingCatalogEdit = false;
    }
    // The editor's canDismiss guard must be released before the reload starts.
    this.isEditDialogOpen = false;
    if (this.owner !== this.session.owner()) return;
    this.mediaStore.catalogEdited(this.config.mode.id, entity.id, this.config.parentId?.(entity), this.editForm.parentGame?.id);
    if (this.current(entity)) await this.config.reload(entity);
  }

  async openMoreMenu(): Promise<void> {
    const entity = this.config.entity();
    const entryId = this.config.libraryEntryId();
    if (!entity || !entryId || this.busy) return;
    const sheet = await this.sheets.create({
      header: entity.name,
      cssClass: 'media-action-sheet',
      buttons: [
        {
          text: 'Remove from library',
          role: 'destructive',
          icon: 'trash-outline',
        },
        { text: 'Cancel', role: 'cancel' },
      ],
    });
    await sheet.present();
    const { role } = await sheet.onDidDismiss();
    if (role === 'destructive' && this.current(entity)) await this.confirmRemoval(entity, { scope: 'library', entryId });
  }

  async confirmDeleteCatalogEntry(): Promise<void> {
    const entity = this.config.entity();
    if (!entity || !this.config.canEdit() || this.busy) return;
    await this.confirmRemoval(entity, { scope: 'catalog' });
  }

  private async confirmRemoval(entity: TEntity, target: Removal): Promise<void> {
    const catalog = target.scope === 'catalog';
    const action = catalog ? 'Delete' : 'Remove';
    const alert = await this.alerts.create({
      header: catalog ? 'Delete from catalog?' : 'Remove from library?',
      subHeader: entity.name,
      message: catalog
        ? [
            'This permanently deletes the ' + this.config.mode.singular + ' and its library entries for everyone.',
            this.config.deleteWarning?.(entity),
            'This cannot be undone.',
          ].filter(Boolean).join(' ')
        : this.config.removeMessage,
      cssClass: 'media-confirm-alert',
      buttons: [
        { text: 'Keep', role: 'cancel' },
        {
          text: action,
          role: 'destructive',
          cssClass: 'media-confirm-alert__destructive',
        },
      ],
    });
    await alert.present();
    // Ionic restores focus and accessibility on dismissal. Closing the parent
    // modal before the alert is gone can leave the list hidden to screen readers.
    const { role } = await alert.onDidDismiss();
    if (role === 'destructive') await this.remove(entity, target);
  }

  private async remove(entity: TEntity, target: Removal): Promise<void> {
    if (this.busy || !this.current(entity)) return;
    const catalog = target.scope === 'catalog';
    if (catalog ? !this.config.canEdit() : target.entryId !== this.config.libraryEntryId()) return;

    this.pending.set(catalog ? 'Deleting from catalog…' : 'Removing from library…');
    this.error.set('');
    try {
      await firstValueFrom(catalog ? this.config.deleteEntity(entity) : this.config.removeEntry(target.entryId));
      if (this.owner !== this.session.owner()) return;
      const kind = this.config.mode.id;
      const parentId = this.config.parentId?.(entity);
      if (catalog) {
        this.mediaStore.removeItem(entity.id, kind, this.config.childIds?.(entity), parentId);
      } else {
        this.mediaStore.libraryEntryRemoved(entity.id, kind, parentId);
      }
      // A slow DELETE may finish after Back or after opening a different season/DLC.
      if (!this.current(entity)) {
        const visible = this.config.entity();
        if (visible && visible.id === parentId && this.current(visible)) await this.config.reload(visible);
        return;
      }
      this.config.close();
      void this.toasts.create({
        message: catalog ? 'Deleted from the catalog.' : 'Removed from your library.',
        cssClass: 'media-success-toast',
        icon: 'checkmark-circle-outline',
        duration: 2400,
        position: 'top',
      }).then(toast => toast.present());
    } catch (error) {
      if (this.current(entity)) {
        this.error.set(extractErrorMessage(error, catalog
          ? 'Could not delete this title. Please try again.'
          : 'Could not remove this title from your library. Please try again.'));
      }
    } finally {
      this.pending.set('');
    }
  }
}
