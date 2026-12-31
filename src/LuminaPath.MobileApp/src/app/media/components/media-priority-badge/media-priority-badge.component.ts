import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { priorityLabel } from '../../models/media-priority';

@Component({
  selector: 'app-media-priority-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span [attr.data-level]="value()" [title]="'Priority ' + label(value())">{{ label(value()) }}</span>`,
  styles: [`
    :host { display: inline-flex; }
    span {
      padding: 3px 7px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 700;
      line-height: 1.3;
      white-space: nowrap;
      color: #374151;
      background: #e5e7eb;
    }
    [data-level="1"] { color: #991b1b; background: #fee2e2; }
    [data-level="2"] { color: #854d0e; background: #fef3c7; }
    [data-level="3"] { color: #1e40af; background: #dbeafe; }
    [data-level="4"] { color: #166534; background: #dcfce7; }
  `],
})
export class MediaPriorityBadgeComponent {
  readonly value = input.required<number | null | undefined>();
  readonly label = priorityLabel;
}
