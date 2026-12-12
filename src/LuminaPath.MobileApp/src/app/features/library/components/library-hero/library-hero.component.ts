import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Collection introduction with projected page actions. */
@Component({
  selector: 'app-library-hero',
  templateUrl: './library-hero.component.html',
  styleUrls: ['./library-hero.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LibraryHeroComponent { readonly discover = input(false); }
