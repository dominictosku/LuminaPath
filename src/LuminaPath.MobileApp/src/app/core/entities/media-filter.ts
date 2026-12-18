export class MediaFilter {
  SearchString = '';
  From: string | null = null;
  To: string | null = null;
  MyMedia = false;
  Status: number | null = null;
  MediaStatus: number | null = null;
  Platform: number | null = null;
  Ownership = 'all';
  Priorities: number[] = [];
  SortBy = 'title';
  SmartFilter = 'none';
  Paging = new Paging();

  resetPaging(): void {
    this.setPageIndex(1);
  }

  setCount(count: number): void {
    this.Paging.Count = count;
    this.Paging.PageIndex = 1;
  }

  setPageIndex(pageIndex: number): void {
    this.Paging.PageIndex = pageIndex;
    this.Paging.Count = 0;
  }
}

export class Paging {
  PageIndex = 1;
  Count = 0;
}
