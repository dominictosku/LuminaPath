import { BacklogItem, KIND_COLORS, StatisticKind } from '../models/statistic.model';

export type GalaxyScope = 'all' | 'completed' | 'active' | 'favorites';

export type GalaxyVec3 = {
  x: number;
  y: number;
  z: number;
};

export type GalaxyStar = {
  key: string;
  item: BacklogItem;
  position: GalaxyVec3;
  color: string;
  radius: number;
  luminosity: number;
  featured: boolean;
  primaryGenre: string;
};

export type GalaxyEdge = {
  fromKey: string;
  toKey: string;
  from: GalaxyVec3;
  to: GalaxyVec3;
  kind: StatisticKind;
  color: string;
};

export type GalaxyCluster = {
  kind: StatisticKind;
  color: string;
  armAngle: number;
  center: GalaxyVec3;
  count: number;
  totalHours: number;
};

export type GalaxyLayout = {
  stars: GalaxyStar[];
  edges: GalaxyEdge[];
  clusters: GalaxyCluster[];
};

const KINDS: readonly StatisticKind[] = ['Games', 'Anime', 'Movies', 'Series'];

const ARM_BASE_ANGLES: Record<StatisticKind, number> = {
  Games: 0.25,
  Anime: Math.PI * 0.5 + 0.25,
  Movies: Math.PI + 0.25,
  Series: Math.PI * 1.5 + 0.25,
};

const ARM_INNER_RADIUS = 5.4;
const ARM_OUTER_RADIUS = 24.5;
const SPIRAL_TWIST = 1.35;

/**
 * Filter owned library items by the active galaxy scope.
 */
export function filterGalaxyItems(
  items: readonly BacklogItem[],
  scope: GalaxyScope,
): BacklogItem[] {
  switch (scope) {
    case 'completed':
      return items.filter((item) => item.completed);
    case 'active':
      return items.filter((item) => item.active);
    case 'favorites':
      return items.filter((item) => (item.rating ?? 0) >= 8);
    case 'all':
    default:
      return [...items];
  }
}

/**
 * Map a StatisticKind to the /library route's mediaKind query param.
 */
export function galaxyLibraryKind(kind: StatisticKind): 'games' | 'animes' | 'movies' | 'series' {
  switch (kind) {
    case 'Games':
      return 'games';
    case 'Anime':
      return 'animes';
    case 'Movies':
      return 'movies';
    case 'Series':
      return 'series';
  }
}

/**
 * Build a deterministic 3D spiral-arm galaxy from owned media items.
 *
 * Each media type occupies one of four logarithmic spiral arms radiating out
 * from the galaxy core. Higher-hour and higher-rated items orbit closer to the
 * glowing spine of their arm and shine brighter; related titles within an arm
 * are linked by sparse constellation filaments.
 */
export function buildGalaxyLayout(items: readonly BacklogItem[]): GalaxyLayout {
  const byKind = new Map<StatisticKind, BacklogItem[]>();
  for (const kind of KINDS) {
    byKind.set(kind, []);
  }
  for (const item of items) {
    byKind.get(item.kind)?.push(item);
  }

  const stars: GalaxyStar[] = [];
  const edges: GalaxyEdge[] = [];
  const clusters: GalaxyCluster[] = [];

  for (const kind of KINDS) {
    const color = KIND_COLORS[kind];
    const baseAngle = ARM_BASE_ANGLES[kind];
    const kindItems = [...(byKind.get(kind) ?? [])].sort((a, b) => {
      const scoreA = starSignificance(a);
      const scoreB = starSignificance(b);
      if (scoreB !== scoreA) return scoreB - scoreA;
      return a.id - b.id;
    });

    const kindStars: GalaxyStar[] = [];
    const total = kindItems.length;
    // Small clusters stay cozy near the luminous inner arm; larger libraries
    // gracefully unfurl outward along the full spiral.
    const armSpan = Math.min(1, 0.25 + Math.log1p(total) / Math.log1p(30));
    const effectiveOuter = ARM_INNER_RADIUS + armSpan * (ARM_OUTER_RADIUS - ARM_INNER_RADIUS);

    kindItems.forEach((item, index) => {
      const key = `${item.kind}:${item.id}`;
      const rng = seededRandom(hashString(`${key}:${item.name}`));

      // Distribute stars along the arm: high-significance titles sit in the
      // bright mid-inner band while larger libraries gracefully spiral outward.
      const t = total <= 1 ? 0.32 : index / (total - 1);
      const radialBase = ARM_INNER_RADIUS + Math.pow(t, 0.85) * (effectiveOuter - ARM_INNER_RADIUS);
      const radialJitter = (rng() - 0.5) * 2.0;
      const radial = Math.max(ARM_INNER_RADIUS * 0.78, radialBase + radialJitter);

      const angleTwist = t * SPIRAL_TWIST * armSpan;
      const spreadWidth = 0.24 + t * 0.34;
      const angleJitter = (rng() - 0.5) * spreadWidth;
      const angle = baseAngle + angleTwist + angleJitter;

      // Vertical lift encodes rating + gentle cosmic thickness.
      const ratingBias = item.rating != null ? ((item.rating - 5.5) / 4.5) * 2.6 : 0;
      const completedBias = item.completed ? 0.55 : -0.2;
      const verticalScatter = (rng() - 0.5) * (2.6 + t * 2.2);
      const y = ratingBias + completedBias + verticalScatter;

      const x = Math.cos(angle) * radial;
      const z = Math.sin(angle) * radial;

      const hours = Math.max(item.consumedHours, item.completed ? item.estimatedHours : 0);
      const hourScale = Math.min(1, Math.log1p(Math.max(0, hours)) / Math.log1p(120));
      const ratingScale = item.rating != null ? Math.max(0, (item.rating - 4) / 6) : 0.25;
      const radius = 0.26 + hourScale * 0.36 + ratingScale * 0.22 + (item.completed ? 0.08 : 0);
      const luminosity = Math.min(1, 0.45 + hourScale * 0.25 + ratingScale * 0.22 + (item.completed ? 0.12 : 0));
      const featured = (item.rating ?? 0) >= 9 || (item.completed && hours >= 50);

      kindStars.push({
        key,
        item,
        position: { x, y, z },
        color,
        radius,
        luminosity,
        featured,
        primaryGenre: extractPrimaryGenre(item.genre),
      });
    });

    stars.push(...kindStars);
    edges.push(...buildArmConstellation(kindStars, kind, color));
    clusters.push(computeClusterSummary(kind, color, baseAngle, kindStars));
  }

  return { stars, edges, clusters };
}

function starSignificance(item: BacklogItem): number {
  const hours = Math.max(item.consumedHours, item.completed ? item.estimatedHours : 0);
  const ratingBoost = (item.rating ?? 0) * 6;
  const statusBoost = item.completed ? 14 : item.active ? 8 : 0;
  return ratingBoost + Math.log1p(Math.max(0, hours)) * 10 + statusBoost;
}

function extractPrimaryGenre(raw: string): string {
  if (!raw) return '';
  const first = raw.split(/[,/|]/)[0]?.trim() ?? '';
  return first;
}

/**
 * Connect stars within the same spiral arm into a crisp, sparse constellation.
 * Prefers nearest neighbors sharing the same primary genre, falling back to the
 * nearest spatial neighbor along the arm so the arm reads as a coherent path.
 */
function buildArmConstellation(
  stars: readonly GalaxyStar[],
  kind: StatisticKind,
  color: string,
): GalaxyEdge[] {
  if (stars.length < 2) return [];

  const edges: GalaxyEdge[] = [];
  const seen = new Set<string>();
  const maxEdgeDistance = stars.length <= 6 ? 14 : 9.5;
  const maxEdges = Math.min(stars.length * 2, 160);

  for (let i = 0; i < stars.length && edges.length < maxEdges; i++) {
    const source = stars[i];
    let bestSameGenre: { star: GalaxyStar; dist: number } | null = null;
    let bestFallback: { star: GalaxyStar; dist: number } | null = null;

    for (let j = 0; j < stars.length; j++) {
      if (i === j) continue;
      const target = stars[j];
      const dist = distance3(source.position, target.position);
      if (dist > maxEdgeDistance) continue;

      if (source.primaryGenre && source.primaryGenre === target.primaryGenre) {
        if (!bestSameGenre || dist < bestSameGenre.dist) {
          bestSameGenre = { star: target, dist };
        }
      }
      if (!bestFallback || dist < bestFallback.dist) {
        bestFallback = { star: target, dist };
      }
    }

    const chosen = bestSameGenre?.star ?? bestFallback?.star;
    if (!chosen) continue;

    const pairKey = source.key < chosen.key
      ? `${source.key}|${chosen.key}`
      : `${chosen.key}|${source.key}`;
    if (seen.has(pairKey)) continue;
    seen.add(pairKey);

    edges.push({
      fromKey: source.key,
      toKey: chosen.key,
      from: source.position,
      to: chosen.position,
      kind,
      color,
    });
  }

  return edges;
}

function computeClusterSummary(
  kind: StatisticKind,
  color: string,
  armAngle: number,
  stars: readonly GalaxyStar[],
): GalaxyCluster {
  if (!stars.length) {
    const fallbackRadius = 11;
    return {
      kind,
      color,
      armAngle,
      center: {
        x: Math.cos(armAngle + 0.35) * fallbackRadius,
        y: 0,
        z: Math.sin(armAngle + 0.35) * fallbackRadius,
      },
      count: 0,
      totalHours: 0,
    };
  }

  let sx = 0;
  let sy = 0;
  let sz = 0;
  let totalHours = 0;
  for (const star of stars) {
    sx += star.position.x;
    sy += star.position.y;
    sz += star.position.z;
    totalHours += star.item.consumedHours;
  }

  return {
    kind,
    color,
    armAngle,
    center: {
      x: sx / stars.length,
      y: sy / stars.length,
      z: sz / stars.length,
    },
    count: stars.length,
    totalHours: Math.round(totalHours * 10) / 10,
  };
}

function distance3(a: GalaxyVec3, b: GalaxyVec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededRandom(seed: number): () => number {
  let state = seed || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
