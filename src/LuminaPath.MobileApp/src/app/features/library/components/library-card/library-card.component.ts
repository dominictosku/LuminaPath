
import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { MediaPosterComponent } from 'src/app/shared/components/media-poster/media-poster.component';
import { MediaModeOption } from 'src/app/shared/services/media-mode.service';
import { mediaImageUrl } from 'src/app/shared/utils/media-url';
import { MediaItem } from 'src/app/media/models/media-item.model';
import { MediaLibraryViewService } from 'src/app/media/services/media-library-view.service';

import { MediaPriorityBadgeComponent } from 'src/app/media/components/media-priority-badge/media-priority-badge.component';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-library-card',
  templateUrl: './library-card.component.html',
  styleUrls: ['./library-card.component.scss'],
  imports: [MediaPriorityBadgeComponent, MediaPosterComponent],
})
export class LibraryCardComponent {
  readonly view = inject(MediaLibraryViewService);

  @Input({ required: true }) item!: MediaItem;
  @Input({ required: true }) mediaMode!: MediaModeOption;
  @Input() isAdding = false;
  @Input() selectionMode = false;
  @Input() selected = false;
  @Input() selectable = false;

  @Output() edit = new EventEmitter<MediaItem>();
  @Output() details = new EventEmitter<MediaItem>();
  @Output() selectionChange = new EventEmitter<MediaItem>();

  imageFor(item: MediaItem): string {
    return mediaImageUrl(item.image);
  }

  openOrSelect(item: MediaItem): void {
    if (this.selectionMode) {
      if (this.selectable) {
        this.selectionChange.emit(item);
      }

      return;
    }

    this.details.emit(item);
  }
}
