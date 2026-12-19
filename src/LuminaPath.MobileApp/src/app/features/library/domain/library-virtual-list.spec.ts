import {
  LIBRARY_LIST_INITIAL_WINDOW_SIZE,
  LIBRARY_LIST_ROW_GAP,
  LIBRARY_LIST_ROW_HEIGHT,
  LIBRARY_LIST_ROW_STRIDE,
  computeLibraryListWindow,
} from './library-virtual-list';

describe('library virtual list', () => {
  it('returns an empty window for no items', () => {
    expect(computeLibraryListWindow({
      totalItems: 0,
      scrollTop: 0,
      viewportHeight: 800,
      offsetTop: 0,
    })).toEqual({ start: 0, end: 0, totalHeight: 0 });
  });

  it('renders an initial slab before the list offset is measured', () => {
    const window = computeLibraryListWindow({
      totalItems: 100,
      scrollTop: 0,
      viewportHeight: 800,
      offsetTop: 0,
    });

    expect(window.start).toBe(0);
    expect(window.end).toBe(LIBRARY_LIST_INITIAL_WINDOW_SIZE);
    expect(window.totalHeight).toBe(100 * LIBRARY_LIST_ROW_HEIGHT + 99 * LIBRARY_LIST_ROW_GAP);
  });

  it('keeps grid rows aligned and includes the final partial row after a resize', () => {
    const input = {
      totalItems: 101, offsetTop: 200, viewportHeight: 600, scrollTop: 3000,
      grid: { columns: 5, rowHeight: 280, gap: 20 },
    };
    const desktop = computeLibraryListWindow(input);
    expect(desktop.start % 5).toBe(0);
    expect(desktop.end % 5).toBe(0);
    expect(desktop.totalHeight).toBe(21 * 300 - 20);
    const mobile = computeLibraryListWindow({
      ...input, grid: { ...input.grid, columns: 2 }, scrollTop: 15000,
    });
    expect(mobile.start % 2).toBe(0);
    expect(mobile.end).toBe(101);
    expect(mobile.totalHeight).toBe(51 * 300 - 20);
    expect(computeLibraryListWindow({ ...input, totalItems: 1 }).start).toBe(0);
  });

  it('computes a buffered visible window after measurement', () => {
    const window = computeLibraryListWindow({
      totalItems: 100,
      scrollTop: 1000,
      viewportHeight: 300,
      offsetTop: 100,
    });

    expect(window.start).toBe(4);
    expect(window.end).toBe(16);
    expect(window.totalHeight).toBe(100 * LIBRARY_LIST_ROW_STRIDE - LIBRARY_LIST_ROW_GAP);
  });
});
