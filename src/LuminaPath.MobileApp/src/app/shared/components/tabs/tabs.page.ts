import { ChangeDetectionStrategy, Component, EnvironmentInjector, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonTabs, IonTabBar, IonTabButton, IonIcon, IonLabel } from '@ionic/angular/standalone';
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
    selector: 'app-tabs',
    templateUrl: 'tabs.page.html',
    styleUrls: ['tabs.page.scss'],
    imports: [RouterLink, IonTabs, IonTabBar, IonTabButton, IonIcon, IonLabel]
})
export class TabsPage {
  public environmentInjector = inject(EnvironmentInjector);

  constructor() {
  }
}
