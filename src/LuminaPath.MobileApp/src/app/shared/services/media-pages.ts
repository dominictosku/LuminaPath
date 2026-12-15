import { EMPTY, Observable, expand, reduce } from 'rxjs';
import { MediaFilter } from 'src/app/core/entities/media-filter';
import { PaginateResult } from 'src/app/core/entities/paginated-result';

type PageSource<T> = { getAll(filter: MediaFilter): Observable<PaginateResult<T>> };

/** For views that need the full result. Keep interactive lists paginated. */
export function collectMediaPages<T>(source: PageSource<T>, filter = new MediaFilter()) {
  const page = (index: number) => {
    const request = Object.assign(new MediaFilter(), filter);
    request.Paging = { PageIndex: index, Count: 100 };
    return source.getAll(request);
  };
  return page(1).pipe(
    expand(result => result.pageIndex < result.totalPages ? page(result.pageIndex + 1) : EMPTY, 1),
    reduce((all, result) => {
      all.data.push(...(result.data ?? []));
      all.totalCount = result.totalCount ?? all.data.length;
      return all;
    }, new PaginateResult<T>()),
  );
}
