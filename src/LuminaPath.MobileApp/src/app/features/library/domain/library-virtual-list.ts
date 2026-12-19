export const LIBRARY_TABLE_ROW_HEIGHT = 72;
export const LIBRARY_LIST_ROW_HEIGHT = 96;
export const LIBRARY_LIST_ROW_GAP = 10;
export const LIBRARY_LIST_ROW_STRIDE = LIBRARY_LIST_ROW_HEIGHT + LIBRARY_LIST_ROW_GAP;
export const LIBRARY_LIST_BUFFER_ROWS = 4;
export const LIBRARY_LIST_INITIAL_WINDOW_SIZE = 24;

export type LibraryListWindow = {
  start: number;
  end: number;
  totalHeight: number;
};

export type GridMetrics = { columns: number; rowHeight: number; gap: number };

export type LibraryListWindowInput = {
  totalItems: number;
  scrollTop: number;
  viewportHeight: number;
  offsetTop: number;
  table?: boolean;
  grid?: GridMetrics;
};

export function computeLibraryListWindow(input: LibraryListWindowInput): LibraryListWindow {
  const total = input.totalItems;
  const columns = input.grid?.columns ?? 1;
  const gap = input.grid?.gap ?? (input.table ? 0 : LIBRARY_LIST_ROW_GAP);
  const stride = input.grid ? input.grid.rowHeight + gap
    : input.table ? LIBRARY_TABLE_ROW_HEIGHT : LIBRARY_LIST_ROW_STRIDE;
  const totalRows = Math.ceil(total / columns);
  const totalHeight = Math.max(0, totalRows * stride - gap);
  if (total === 0) return { start: 0, end: 0, totalHeight };

  if (!input.offsetTop) {
    const initialRows = Math.ceil(LIBRARY_LIST_INITIAL_WINDOW_SIZE / columns);
    return { start: 0, end: Math.min(total, initialRows * columns), totalHeight };
  }

  const startY = Math.max(0, input.scrollTop - input.offsetTop);
  const buffer = input.grid ? 2 : LIBRARY_LIST_BUFFER_ROWS;
  // Clamp after a dataset shrinks, before the browser adjusts scrollTop.
  const firstRow = Math.min(totalRows - 1, Math.floor(startY / stride));
  const start = Math.max(0, firstRow - buffer) * columns;
  const end = Math.min(total, (Math.ceil((startY + input.viewportHeight) / stride) + buffer) * columns);
  return { start, end, totalHeight };
}
