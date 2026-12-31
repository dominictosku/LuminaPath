import { HttpClient } from '@angular/common/http';
import { inject } from '@angular/core';
import { ApiEndpointService } from 'src/app/core/services/api-endpoint.service';
import { ApiService } from './api.service';
import type { LibraryEntryDetails } from '../models/library-entry-details';

/**
 * Shared base for user-library media services (`MyAnimeService`,
 * `MySeriesService`, `MyMovieService`) whose create/update payloads differ
 * only by endpoint slug, foreign-key property name, and whether episodes apply.
 */
export abstract class MyMediaBaseService<TEntity extends object> extends ApiService<TEntity> {
  protected constructor(
    endpoint: string,
    private readonly foreignKeyField: string,
    private readonly includeEpisode: boolean,
  ) {
    super(inject(HttpClient), inject(ApiEndpointService), endpoint);
  }

  addToLibrary(mediaId: number, details: LibraryEntryDetails) {
    return this.post(this.createRequest(0, mediaId, details));
  }

  updateLibraryEntry(entryId: number, mediaId: number, details: LibraryEntryDetails) {
    return this.put(entryId, this.createRequest(entryId, mediaId, details));
  }

  private createRequest(id: number, mediaId: number, details: LibraryEntryDetails): TEntity {
    const payload: Record<string, unknown> = {
      id,
      [this.foreignKeyField]: mediaId,
      status: details.status,
      timeSpend: details.timeSpend,
      priority: details.priority,
      rating: details.rating,
      startDate: details.startDate,
      endDate: details.endDate,
      currentWatchTimeMinutes: details.timeSpend == null ? null : Math.round(Number(details.timeSpend) * 60),
    };
    if (this.includeEpisode) {
      payload['currentEpisode'] = details.currentEpisode ?? null;
    }
    return payload as TEntity;
  }
}
