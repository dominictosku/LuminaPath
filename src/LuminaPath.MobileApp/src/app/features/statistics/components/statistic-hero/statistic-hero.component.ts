import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { IonSkeletonText } from '@ionic/angular/standalone';

import { HealthTone } from '../../models/statistic.model';

/**
 * Statistics heading and backlog health score.
 */
@Component({
  selector: 'app-statistic-hero',
  templateUrl: './statistic-hero.component.html',
  imports: [IonSkeletonText],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatisticHeroComponent {
  readonly healthScore = input<number>(100);
  readonly healthTone = input<HealthTone>('good');
  readonly isLoading = input<boolean>(false);
}
