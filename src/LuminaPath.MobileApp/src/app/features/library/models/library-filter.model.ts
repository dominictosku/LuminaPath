export type ViewMode = 'grid' | 'list' | 'table';
export type OwnershipFilter = 'all' | 'mine' | 'catalog';
export type ReleaseDateFilter = 'all' | 'released' | 'upcoming' | 'this-year' | 'last-year' | 'custom';
export type SortMode = 'title' | 'priority-asc' | 'priority-desc' | 'release-desc' | 'release-asc' | 'rating-desc' | 'remaining-asc' | 'recently-added' | 'best-finish' | 'tracked-desc';
export type SmartFilter = 'none' | 'short' | 'abandoned' | 'best';

export type LibraryFilterState = {
  searchTerm: string;
  ownershipFilter: OwnershipFilter;
  priorities?: number[];
  statusFilter: string; // 'all' | numeric status code as string
  platformFilter: string; // 'all' | numeric platform id as string
  releaseDateFilter: ReleaseDateFilter;
  releaseDateFrom: string; // 'YYYY-MM-DD' input value
  releaseDateTo: string;
  sortMode: SortMode;
  smartFilter: SmartFilter;
};

export type LibraryFilterPreset = LibraryFilterState & {
  id: string;
  name: string;
  mediaModeId: string;
};
