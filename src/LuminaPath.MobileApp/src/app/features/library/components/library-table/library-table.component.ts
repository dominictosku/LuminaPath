import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { IonIcon } from '@ionic/angular/standalone';
import { MediaModeOption } from 'src/app/shared/services/media-mode.service';
import { mediaImageUrl } from 'src/app/shared/utils/media-url';
import { LIBRARY_TABLE_ROW_HEIGHT, LibraryListWindow } from '../../domain/library-virtual-list';
import { MediaItem } from 'src/app/media/models/media-item.model';
import { LibraryBulkActions } from '../../services/library-bulk-actions';
import { MediaLibraryViewService } from 'src/app/media/services/media-library-view.service';
import { MediaPriorityBadgeComponent } from 'src/app/media/components/media-priority-badge/media-priority-badge.component';

@Component({
  selector: 'app-library-table',
  templateUrl: './library-table.component.html',
  styleUrls: ['./library-table.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonIcon, MediaPriorityBadgeComponent],
})
export class LibraryTableComponent {
  readonly items = input.required<MediaItem[]>();
  readonly window = input.required<LibraryListWindow>();
  readonly mediaMode = input.required<MediaModeOption>();
  readonly savingId = input<number | null>(null);
  readonly details = output<MediaItem>();
  readonly edit = output<MediaItem>();

  readonly bulk = inject(LibraryBulkActions);
  readonly view = inject(MediaLibraryViewService);
  readonly imageFor = mediaImageUrl;
  readonly rowHeight = LIBRARY_TABLE_ROW_HEIGHT;
}
