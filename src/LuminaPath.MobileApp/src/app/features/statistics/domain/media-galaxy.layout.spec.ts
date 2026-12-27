import { BacklogItem } from '../models/statistic.model';
import {
  buildGalaxyLayout,
  filterGalaxyItems,
  galaxyLibraryKind,
} from './media-galaxy.layout';

function makeItem(overrides: Partial<BacklogItem> = {}): BacklogItem {
  return {
    id: 1,
    kind: 'Games',
    name: 'Elden Ring',
    status: 4,
    statusLabel: 'Completed',
    estimatedHours: 80,
    consumedHours: 95,
    remainingHours: 0,
    completed: true,
    active: false,
    dropped: false,
    rating: 10,
    genre: 'RPG, Action',
    imageUrl: null,
    startDate: null,
    endDate: null,
    ...overrides,
  };
}

describe('media-galaxy.layout', () => {
  it('filters library items by galaxy scope', () => {
    const items = [
      makeItem({ id: 1, completed: true, active: false, rating: 9 }),
      makeItem({ id: 2, completed: false, active: true, rating: 7 }),
      makeItem({ id: 3, completed: false, active: false, rating: 8 }),
      makeItem({ id: 4, completed: true, active: false, rating: null }),
    ];

    expect(filterGalaxyItems(items, 'all').map((item) => item.id)).toEqual([1, 2, 3, 4]);
    expect(filterGalaxyItems(items, 'completed').map((item) => item.id)).toEqual([1, 4]);
    expect(filterGalaxyItems(items, 'active').map((item) => item.id)).toEqual([2]);
    expect(filterGalaxyItems(items, 'favorites').map((item) => item.id)).toEqual([1, 3]);
  });

  it('produces deterministic star positions, clusters, and genre-linked constellation edges', () => {
    const items = [
      makeItem({ id: 1, kind: 'Games', name: 'Elden Ring', genre: 'RPG, Action', consumedHours: 120, rating: 10 }),
      makeItem({ id: 2, kind: 'Games', name: 'Baldur Gate 3', genre: 'RPG', consumedHours: 90, rating: 9 }),
      makeItem({ id: 3, kind: 'Anime', name: 'Frieren', genre: 'Fantasy', consumedHours: 12, rating: 10 }),
      makeItem({ id: 4, kind: 'Movies', name: 'Dune', genre: 'Sci-Fi', consumedHours: 2.5, rating: 8 }),
      makeItem({ id: 5, kind: 'Series', name: 'Arcane', genre: 'Animation', consumedHours: 12, rating: 9 }),
    ];

    const first = buildGalaxyLayout(items);
    const second = buildGalaxyLayout(items);

    expect(first).toEqual(second);
    expect(first.stars).toHaveLength(5);
    expect(first.clusters.map((cluster) => ({ kind: cluster.kind, count: cluster.count }))).toEqual([
      { kind: 'Games', count: 2 },
      { kind: 'Anime', count: 1 },
      { kind: 'Movies', count: 1 },
      { kind: 'Series', count: 1 },
    ]);

    const eldenStar = first.stars.find((star) => star.key === 'Games:1')!;
    const duneStar = first.stars.find((star) => star.key === 'Movies:4')!;
    expect(eldenStar.featured).toBe(true);
    expect(eldenStar.radius).toBeGreaterThan(duneStar.radius);
    expect(first.edges.some((edge) => edge.kind === 'Games')).toBe(true);
  });

  it('maps statistic kinds to library route query kinds', () => {
    expect(galaxyLibraryKind('Games')).toBe('games');
    expect(galaxyLibraryKind('Anime')).toBe('animes');
    expect(galaxyLibraryKind('Movies')).toBe('movies');
    expect(galaxyLibraryKind('Series')).toBe('series');
  });
});
