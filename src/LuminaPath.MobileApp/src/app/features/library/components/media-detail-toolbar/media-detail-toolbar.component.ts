import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { IonButton, IonButtons, IonIcon, IonSpinner, IonTitle, IonToolbar } from '@ionic/angular/standalone';
import { MediaDetailController } from '../../services/media-detail.controller';

@Component({
  selector: 'app-media-detail-toolbar',
  templateUrl: './media-detail-toolbar.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonButtons, IonIcon, IonSpinner, IonTitle, IonToolbar],
  styles: [':host { display: block; }'],
})
export class MediaDetailToolbarComponent<T extends { id: number; name: string }> {
  readonly actions = input.required<MediaDetailController<T>>();
  readonly title = input.required<string>();
  readonly singular = input.required<string>();
  readonly isModal = input(false);
  readonly canEdit = input(false);
  readonly inLibrary = input(false);
  readonly disabled = input(false);
  readonly back = output<void>();
}
