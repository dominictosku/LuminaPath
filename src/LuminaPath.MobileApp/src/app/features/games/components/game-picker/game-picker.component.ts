import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal } from '@angular/core';
import { switchMap, timer } from 'rxjs';
import { MediaFilter } from 'src/app/core/entities/media-filter';
import { formatShortDate } from 'src/app/shared/utils/format';
import { GameSummary } from '../../models/games.model';
import { GameService } from '../../services/game.service';

@Component({
  selector: 'app-game-picker',
  templateUrl: './game-picker.component.html',
  styleUrl: './game-picker.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GamePickerComponent {
  private readonly games = inject(GameService);
  readonly excludeId = input<number>();
  readonly disabled = input(false);
  readonly linkAsDlc = input(false);
  readonly picked = output<GameSummary>();
  readonly query = signal('');
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly matches = signal<GameSummary[]>([]);
  readonly pending = signal(false);
  readonly failed = signal(false);
  readonly release = formatShortDate;

  constructor() {
    effect((cleanup) => {
      const term = this.query().trim();
      const page = this.page();
      const exclude = this.excludeId();
      this.matches.set([]);
      this.failed.set(false);
      this.pages.set(1);
      this.pending.set(!!term);
      if (!term) return;

      const filter = new MediaFilter();
      filter.SearchString = term;
      if (this.linkAsDlc()) filter.SmartFilter = 'dlc-candidates';
      filter.setCount(8);
      filter.Paging.PageIndex = page;
      const search = timer(250).pipe(switchMap(() => this.games.getAll(filter))).subscribe({
        next: result => {
          this.matches.set(result.data.filter(game => game.id !== exclude && !game.parentGameId));
          this.pages.set(result.totalPages);
          this.pending.set(false);
        },
        error: () => {
          this.failed.set(true);
          this.pending.set(false);
        },
      });
      cleanup(() => search.unsubscribe());
    });
  }

  search(value: string): void {
    this.page.set(1);
    this.query.set(value);
  }
}
