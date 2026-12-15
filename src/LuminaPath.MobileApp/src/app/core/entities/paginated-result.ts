export class PaginateResult<T> {
  data: T[] = [];
  pageIndex = 1;
  totalPages = 1;
  totalCount = 0;
}
