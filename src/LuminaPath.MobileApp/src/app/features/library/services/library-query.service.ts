import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import type { ApiSchemas } from 'src/app/shared/api/api-schema.types';
import { ApiEndpointService } from 'src/app/shared/services/api-endpoint.service';

export type LibrarySummary = { total: number; completed: number; active: number };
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
