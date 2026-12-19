import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import type { ApiSchemas } from 'src/app/shared/api/api-schema.types';
import { MediaMode } from 'src/app/shared/services/media-mode.service';
import { ApiEndpointService } from 'src/app/shared/services/api-endpoint.service';

export type LibrarySummary = { total: number; completed: number; active: number };
export type CollectionStats = {
  total: number; active: number; remainingHours: number | null;
  short: number; stalled: number; finishable: number;
};
export type CalendarRelease = { id: number; name: string; releaseDate: string };

@Injectable({ providedIn: 'root' })
export class LibraryQueryService {
  private readonly http = inject(HttpClient);
  private readonly api = inject(ApiEndpointService);

  summary() {
    return this.http.get<ApiSchemas['LibrarySummary']>(this.api.url('library/summary'), { withCredentials: true })
      .pipe(map(row => ({
        total: Number(row.total), completed: Number(row.completed), active: Number(row.active),
      })));
  }

  collection(kind: MediaMode) {
    return this.http.get<ApiSchemas['CollectionStats']>(this.api.url(`library/collection/${kind}`), { withCredentials: true })
      .pipe(map((row): CollectionStats => ({
        total: Number(row.total), active: Number(row.active),
        remainingHours: row.remainingHours == null ? null : Number(row.remainingHours),
        short: Number(row.short), stalled: Number(row.stalled), finishable: Number(row.finishable),
      })));
  }

  releaseAlerts(today: Date) {
    return this.http.get<ApiSchemas['ReleaseAlert'][]>(this.api.url('library/release-alerts'), {
      withCredentials: true, params: { today: today.toISOString() },
    }).pipe(map(rows => rows.map((row): CalendarRelease => ({
      id: Number(row.id), name: row.name, releaseDate: row.releaseDate,
    }))));
  }

  gameOptions(search = '') {
    return this.http.get<ApiSchemas['LibraryGameOption'][]>(this.api.url('library/game-options'), {
      withCredentials: true, params: { search },
    }).pipe(map(rows => rows.map(row => ({
      myGameId: Number(row.myGameId), gameName: row.gameName ?? '',
      playtime: row.playtime == null ? null : Number(row.playtime),
    }))));
  }

  releases(range: { from: Date; to: Date }) {
    return this.http.get<ApiSchemas['CalendarRelease'][]>(this.api.url('library/releases'), {
      withCredentials: true, params: { from: range.from.toISOString(), to: range.to.toISOString() },
    }).pipe(map(rows => rows.map(row => ({
      id: Number(row.id), name: row.name ?? '', releaseDate: row.releaseDate ?? '',
    }))));
  }
}
