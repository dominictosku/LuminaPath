import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { IonIcon } from '@ionic/angular/standalone';
import { placeholderImage } from '../../../utils/media-url';

@Component({
  selector: 'app-detail-cover',
  imports: [IonIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (url() && url() !== placeholder && failedUrl() !== url()) {
      <img class="cover" [src]="url()" [alt]="title()" (error)="failedUrl.set(url())" />
    } @else {
      <ion-icon class="cover-fallback" [name]="icon()" aria-hidden="true" />
    }
  `,
})
export class DetailCoverComponent {
  readonly url = input.required<string>();
  readonly title = input.required<string>();
  readonly icon = input.required<string>();
  protected readonly placeholder = placeholderImage;
  protected readonly failedUrl = signal('');
}
