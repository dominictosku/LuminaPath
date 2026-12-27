export type JourneyCategory = 'media' | 'quest' | 'achievement' | 'release';

export type JourneyEra = 'past' | 'present' | 'future';

export type JourneyVec3 = {
  x: number;
  y: number;
  z: number;
};

export type JourneyMilestone = {
  id: string;
  category: JourneyCategory;
  era: JourneyEra;
  date: Date;
  title: string;
  subtitle: string;
  badge: string;
  color: string;
  icon: string;
  imageUrl?: string | null;
  detailText?: string;
  featured: boolean;
  route: string[];
  queryParams?: Record<string, string | number>;
};

export type PositionedMilestone = JourneyMilestone & {
  /** Normalized position along the path [0, 1]. */
  t: number;
  /** Point directly on the path centerline. */
  anchor: JourneyVec3;
  /** Elevated beacon position beside the path. */
  position: JourneyVec3;
  /** Radius scale of the glowing beacon. */
  radius: number;
};

export type JourneyPathData = {
  milestones: PositionedMilestone[];
  /** Normalized path position of the "Today" portal. */
  nowT: number;
  pastCount: number;
  futureCount: number;
};

export const JOURNEY_CATEGORY_COLORS: Record<JourneyCategory, string> = {
  media: '#60a5fa',
  quest: '#34d399',
  achievement: '#fbbf24',
  release: '#c084fc',
};
