import { signal } from '@angular/core';

import type { Quest } from '../../../quests/services/quest-board.service';
import type { LibraryGameOption } from '../domain/weekly-schedule.drafts';
import type { WeekScheduleBlock, WeekScheduleDay } from '../domain/weekly-schedule.helpers';
import {
  blockDragPayload,
  blockDragPreview,
  dragData,
  dragId,
  dragPreviewTransform as formatDragPreviewTransform,
  gameDragPayload,
  gameDragPreview,
  questDragPayload,
  questDragPreview,
  type DragPayload,
  type DragPreview,
  type DragPreviewContent,
} from '../domain/weekly-schedule.drag';

/**
 * Owns HTML5 drag-and-drop state, floating drag preview coordinates, and active
 * drop-slot highlighting for the weekly schedule planner. A plain class with
 * signal-backed getters so OnPush / Zoneless views react to drag state updates.
 */
export class WeeklyScheduleDragController {
  private readonly dragPreviewSignal = signal<DragPreview | null>(null);
  private readonly activeDropSlotSignal = signal<string | null>(null);
  private readonly activeDragIdSignal = signal<string | null>(null);

  private dragged: DragPayload | null = null;
  private transparentDragImage: HTMLCanvasElement | null = null;

  get dragPreview(): DragPreview | null {
    return this.dragPreviewSignal();
  }

  get activeDropSlot(): string | null {
    return this.activeDropSlotSignal();
  }

  get activeDragId(): string | null {
    return this.activeDragIdSignal();
  }

  startDrag(event: DragEvent, payload: DragPayload, preview: DragPreviewContent): void {
    this.dragged = payload;
    this.activeDragIdSignal.set(dragId(payload));
    this.activeDropSlotSignal.set(null);
    this.dragPreviewSignal.set({
      ...preview,
      x: event.clientX,
      y: event.clientY,
    });

    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = payload.type === 'game' ? 'copy' : 'move';
      event.dataTransfer.setData('text/plain', dragData(payload));
      this.setTransparentDragImage(event.dataTransfer);
    }
  }

  dragQuest(event: DragEvent, quest: Quest, folderColor: string): void {
    this.startDrag(event, questDragPayload(quest), questDragPreview(quest, folderColor));
  }

  dragGame(event: DragEvent, game: LibraryGameOption): void {
    this.startDrag(event, gameDragPayload(game), gameDragPreview(game));
  }

  dragBlock(event: DragEvent, block: WeekScheduleBlock): void {
    const payload = blockDragPayload(block);
    if (!payload) return;
    this.startDrag(
      event,
      payload,
      blockDragPreview(
        block,
        block.projected ? 'Move occurrence' : block.kind === 'quest' ? 'Move quest' : 'Move session',
      ),
    );
  }

  allowDrop(event: DragEvent, day: WeekScheduleDay, minutes: number): void {
    if (!this.dragged) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = this.dragged.type === 'game' ? 'copy' : 'move';
    }
    this.activeDropSlotSignal.set(this.slotKey(day, minutes));
    this.updateDragPreviewPosition(event);
  }

  clearDropSlot(key: string): void {
    if (this.activeDropSlotSignal() === key) {
      this.activeDropSlotSignal.set(null);
    }
  }

  endDrag(): void {
    this.dragged = null;
    this.dragPreviewSignal.set(null);
    this.activeDropSlotSignal.set(null);
    this.activeDragIdSignal.set(null);
  }

  extractDropPayload(event: DragEvent): DragPayload | null {
    if (!this.dragged) return null;
    event.preventDefault();
    const payload = this.dragged;
    this.endDrag();
    return payload;
  }

  isDraggingItem(id: string): boolean {
    return this.activeDragIdSignal() === id;
  }

  isActiveDropSlot(day: WeekScheduleDay, minutes: number): boolean {
    return this.activeDropSlotSignal() === this.slotKey(day, minutes);
  }

  slotKey(day: WeekScheduleDay, minutes: number): string {
    return `${day.key}-${minutes}`;
  }

  dragPreviewTransform(): string {
    return formatDragPreviewTransform(this.dragPreviewSignal());
  }

  private updateDragPreviewPosition(event: DragEvent): void {
    const preview = this.dragPreviewSignal();
    if (!preview) return;
    const nextX = event.clientX || preview.x;
    const nextY = event.clientY || preview.y;
    this.dragPreviewSignal.set({
      ...preview,
      x: nextX,
      y: nextY,
    });
  }

  private setTransparentDragImage(dataTransfer: DataTransfer): void {
    if (!this.transparentDragImage) {
      this.transparentDragImage = document.createElement('canvas');
      this.transparentDragImage.width = 1;
      this.transparentDragImage.height = 1;
    }

    dataTransfer.setDragImage(this.transparentDragImage, 0, 0);
  }
}
