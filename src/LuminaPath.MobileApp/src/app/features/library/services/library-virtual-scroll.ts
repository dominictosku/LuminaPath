import { Signal, computed, signal } from '@angular/core';

import { MediaItem } from 'src/app/media/models/media-item.model';
import { ViewMode } from '../models/library-filter.model';
import { computeLibraryListWindow, GridMetrics } from '../domain/library-virtual-list';

/**
 * Windowing state for the poster grid, compact list and table: it tracks scroll position,
 * viewport height, and the list's offset inside the scroll container, and
 * derives the slice of items to render (plus the spacer height).
 *
 * Plain class (not a service): it's seeded with the page's `filteredItems`
 * signal and owns only reactive state — the DOM wiring (scroll/resize events,
 * anchor measurement) stays in the page where the element refs live.
 */
export class LibraryVirtualScroll {
  private readonly scrollTop = signal(0);
  // Sensible non-zero starting value so the *first* paint shows a real window
  // of rows instead of waiting for a resize event.
  private readonly viewportHeight = signal(typeof window !== 'undefined' ? window.innerHeight : 800);
  private readonly offsetTop = signal(0);

  private readonly grid = signal<GridMetrics | undefined>(undefined);
  readonly gridPadding = computed(() => {
    const grid = this.grid();
    if (!grid) return { top: 0, bottom: 0 };
    const { start, end } = this.window();
    const stride = grid.rowHeight + grid.gap;
    return {
      top: start / grid.columns * stride,
      bottom: Math.ceil((this.items().length - end) / grid.columns) * stride,
    };
  });

  /** Visible-row bounds + total spacer height for the current scroll state. */
  readonly window = computed(() =>
    computeLibraryListWindow({
      totalItems: this.items().length,
      scrollTop: this.scrollTop(),
      viewportHeight: this.viewportHeight(),
      offsetTop: this.layout() === 'grid' && !this.grid() ? 0 : this.offsetTop(),
      table: this.layout() === 'table',
      grid: this.layout() === 'grid' ? this.grid() : undefined,
    }),
    { equal: (a, b) => a.start === b.start && a.end === b.end && a.totalHeight === b.totalHeight },
  );

  /** The items inside the current window — the only rows actually rendered. */
  readonly visibleItems = computed(() => this.items().slice(this.window().start, this.window().end));

  constructor(private readonly items: Signal<MediaItem[]>, private readonly layout: Signal<ViewMode>) {}

  measureGrid(element: HTMLElement): void {
    const card = element.firstElementChild;
    if (!card) return;
    const styles = getComputedStyle(element);
    const columns = styles.gridTemplateColumns.split(' ').length;
    const gap = parseFloat(styles.rowGap) || 0;
    const rowHeight = card.getBoundingClientRect().height;
    if (rowHeight > 0) this.grid.set({ columns, gap, rowHeight });
  }

  onScroll(scrollTop: number | undefined): void {
    if (typeof scrollTop === 'number') {
      this.scrollTop.set(scrollTop);
    }
  }

  syncViewportHeight(): void {
    if (typeof window !== 'undefined') {
      this.viewportHeight.set(window.innerHeight);
    }
  }

  setOffsetTop(value: number): void {
    this.offsetTop.set(value);
  }
}
