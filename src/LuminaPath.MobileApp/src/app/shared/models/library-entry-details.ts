export type LibraryEntryDetails = {
  status: number;
  timeSpend: number | null;
  rating?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  personalNotes?: string | null;
  currentEpisode?: number | null;
};
