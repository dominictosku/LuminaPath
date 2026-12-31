import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { EMPTY, catchError, filter, switchMap, take } from 'rxjs';
import { MediaItem } from 'src/app/media/models/media-item.model';
import { MediaLibraryFacade } from 'src/app/media/services/media-library.facade';
import { MediaMode, MediaModeService } from 'src/app/shared/services/media-mode.service';
import { extractErrorMessage } from 'src/app/shared/utils/extract-error';

interface TrackingEditor {
  open(item: MediaItem): void;
  close(): void;
  error(message: string): void;
}

/** Page-scoped so Library and Discover can keep separate modal histories. */
@Injectable()
export class LibraryDetailNavigation {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  private readonly modes = inject(MediaModeService);
  private readonly library = inject(MediaLibraryFacade);
  private editingFromRoute = false;

  readonly isDiscover = this.route?.snapshot.data?.['discover'] === true;
  private readonly path = this.isDiscover ? '/discover' : '/library';
  readonly active = signal<{ kind: MediaMode; id: number } | null>(null);
  readonly isOpen = signal(false);

  connect(editor: TrackingEditor): void {
    this.route?.queryParamMap.pipe(
      // Back or a new deep link cancels any in-flight editor lookup.
      switchMap(params => {
        const kind = this.modes.options.find(option => option.id === params.get('mediaKind'))?.id;
        const id = Number(params.get('mediaId'));
        const editId = Number(params.get('editMediaId'));
        const showDetail = Number.isInteger(id) && id > 0;
        if (this.editingFromRoute) editor.close();
        this.editingFromRoute = false;
        if (kind && showDetail) {
          this.modes.select(kind);
          this.active.set({ kind, id });
          this.isOpen.set(true);
          return EMPTY;
        }

        this.isOpen.set(false);
        if (!kind || !Number.isInteger(editId) || editId <= 0) return EMPTY;
        this.editingFromRoute = true;
        this.modes.select(kind);
        return this.library.get(editId, kind).pipe(
          take(1),
          filter(() => this.editingFromRoute && this.modes.mode().id === kind),
          catchError(error => {
            editor.error(extractErrorMessage(error, 'Tracking details could not be loaded. Please try again.'));
            this.clearEditor();
            return EMPTY;
          }),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(item => editor.open(item));
  }

  clearEditor(): void {
    if (!this.editingFromRoute) return;
    this.editingFromRoute = false;
    void this.router.navigate([this.path], {
      queryParams: { editMediaId: null, mediaKind: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  open(item: MediaItem): void {
    void this.router.navigate([this.path], {
      queryParams: { mediaKind: item.kind, mediaId: item.id, editMediaId: null },
      queryParamsHandling: 'merge',
      replaceUrl: this.editingFromRoute,
    });
  }

  close(): void {
    if (!this.isOpen()) return;
    this.isOpen.set(false);
    void this.router.navigate([this.path], {
      queryParams: { mediaKind: null, mediaId: null, editMediaId: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  willDismiss(event: Event): void {
    // A nested catalog editor also emits Ionic overlay events.
    if (event.target === event.currentTarget) this.close();
  }

  didDismiss(event?: Event): void {
    if (event && event.target !== event.currentTarget) return;
    // Navigation may have reopened the modal during its exit animation.
    if (!this.isOpen()) this.active.set(null);
  }
}
