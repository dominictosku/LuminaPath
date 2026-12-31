import { ChangeDetectionStrategy, Component, OnDestroy, effect, input, model, output } from '@angular/core';
import { mediaPriorities, priorityLabel } from 'src/app/media/models/media-priority';
import { FormsModule } from '@angular/forms';
import { IonButton, IonIcon } from '@ionic/angular/standalone';
import { MediaFilterTabsComponent, MediaFilterTab } from 'src/app/shared/components/media-filter-tabs/media-filter-tabs.component';

import {
  LibraryFilterPreset,
  OwnershipFilter,
  ReleaseDateFilter,
  SmartFilter,
  SortMode,
  ViewMode,
} from '../../models/library-filter.model';

type StatusOption = { value: string | number; label: string };
type PlatformOption = { value: string | number; label: string };
type SortOption = { value: SortMode; label: string };

/**
 * Top-of-page filter / sort / preset toolbar. Owns the input event handling
 * and a debounced search mirror; emits a single `apply` whenever any
 * control changes so the page can reload. Preset CRUD bubbles up as
 * dedicated events because the page persists them via service.
 *
 * Search uses a 200 ms local debounce so typing feels instant while the
 * upstream `searchTerm` write — which triggers a reload — only fires once
 * the user pauses.
 */
@Component({
  selector: 'app-library-toolbar',
  templateUrl: './library-toolbar.component.html',
  styleUrls: ['./library-toolbar.component.scss'],
  imports: [FormsModule, IonButton, IonIcon, MediaFilterTabsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LibraryToolbarComponent implements OnDestroy {
  // Two-way bound filter state — the page is the source of truth, the
  // toolbar mutates these as the user touches controls.
  readonly searchTerm = model<string>('');
  readonly viewMode = model<ViewMode>('grid');
  readonly ownershipFilter = model<OwnershipFilter>('all');
  readonly priorityOptions = mediaPriorities;
  readonly priorityLabel = priorityLabel;
  readonly priorities = model<number[]>([]);
  readonly statusFilter = model<string>('all');
  readonly platformFilter = model<string>('all');
  readonly releaseDateFilter = model<ReleaseDateFilter>('all');
  readonly releaseDateFrom = model<string>('');
  readonly releaseDateTo = model<string>('');
  readonly sortMode = model<SortMode>('title');
  readonly smartFilter = model<SmartFilter>('none');
  readonly presetName = model<string>('');

  // Read-only context the toolbar renders against.
  readonly statusOptions = input<StatusOption[]>([]);
  readonly platforms = input<PlatformOption[]>([]);
  readonly sortOptions = input<SortOption[]>([]);
  readonly savedPresets = input<LibraryFilterPreset[]>([]);
  readonly shortGameCount = input<number>(0);
  readonly abandonedGameCount = input<number>(0);
  readonly hasNextBest = input<boolean>(false);
  readonly isDiscover = input(false);
  readonly isGamesMode = input<boolean>(false);

  readonly mediaOptions = input<readonly MediaFilterTab[]>([]);
  readonly mediaModeId = input('games');
  readonly mediaModeChange = output<string>();
  readonly apply = output<void>();
  readonly savePreset = output<void>();
  readonly applyPreset = output<LibraryFilterPreset>();
  readonly deletePreset = output<LibraryFilterPreset>();

  /** Local search mirror so the input stays responsive during the debounce. */
  inputValue = '';
  private debounceTimer: number | undefined;
  private static readonly DEBOUNCE_MS = 200;

  constructor() {
    // Mirror parent writes (preset apply, clearFilters) back into the input.
    effect(() => {
      const next = this.searchTerm();
      if (next !== this.inputValue) {
        this.inputValue = next;
      }
    });
  }

  ngOnDestroy(): void {
    this.cancelPendingSearch();
  }

  cancelPendingSearch(): void {
    if (this.debounceTimer !== undefined) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = undefined;
      this.inputValue = this.searchTerm();
    }
  }

  onSearchInput(value: string): void {
    this.inputValue = value;
    if (this.debounceTimer !== undefined) {
      window.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = undefined;
      this.searchTerm.set(value);
      this.apply.emit();
    }, LibraryToolbarComponent.DEBOUNCE_MS);
  }

  /** Reset the custom-range inputs when the user picks a non-custom preset. */
  onReleaseDateFilterChange(): void {
    if (this.releaseDateFilter() !== 'custom') {
      this.releaseDateFrom.set('');
      this.releaseDateTo.set('');
    }
    this.apply.emit();
  }

  onCustomReleaseDateChange(): void {
    if (this.releaseDateFilter() !== 'custom') return;
    this.apply.emit();
  }

  togglePriority(value: number): void {
    this.priorities.update(current => current.includes(value)
      ? current.filter(p => p !== value) : [...current, value].sort());
    this.apply.emit();
  }

  toggleSmartFilter(target: SmartFilter): void {
    const next = this.smartFilter() === target ? 'none' : target;
    this.smartFilter.set(next);
    // "best" is special: it pre-configures the other filters so the result
    // is meaningful instead of just changing the sort mode.
    if (next === 'best') {
      this.cancelPendingSearch();
      this.ownershipFilter.set('mine');
      this.statusFilter.set('all');
      this.platformFilter.set('all');
      this.searchTerm.set('');
      this.sortMode.set('best-finish');
      this.inputValue = '';
    } else if (this.sortMode() === 'best-finish') {
      this.sortMode.set('title');
    }
    this.apply.emit();
  }

  clearFilter(filter: 'search' | 'status' | 'platform' | 'release' | 'smart'): void {
    if (filter === 'search') {
      this.cancelPendingSearch();
      this.searchTerm.set('');
      this.inputValue = '';
    }
    if (filter === 'status') this.statusFilter.set('all');
    if (filter === 'platform') this.platformFilter.set('all');
    if (filter === 'release') {
      this.releaseDateFilter.set('all');
      this.releaseDateFrom.set('');
      this.releaseDateTo.set('');
    }
    if (filter === 'smart') {
      this.smartFilter.set('none');
      if (this.sortMode() === 'best-finish') this.sortMode.set('title');
    }
    this.apply.emit();
  }

  get statusLabel(): string {
    return this.statusOptions().find((option) => String(option.value) === this.statusFilter())?.label ?? this.statusFilter();
  }

  get platformLabel(): string {
    return this.platforms().find((option) => String(option.value) === this.platformFilter())?.label ?? this.platformFilter();
  }

  trackByPreset(_: number, preset: LibraryFilterPreset): string {
    return preset.id;
  }
}
