import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiEndpointService } from 'src/app/shared/services/api-endpoint.service';

export interface SteamStatusResponse {
  configured: boolean;
}

export interface SteamPreviewResponse {
  steamId: string;
  personaName?: string | null;
  totalGames?: number;
  games?: { name: string; playtimeHours?: number }[];
}

export interface SteamImportResponse {
  result?: {
    steamId: string;
    total: number;
    imported?: number;
    updated?: number;
  };
  message?: string;
}

export interface PsnStatusResponse {
  configured: boolean;
  psnOnlineId: string | null;
  psnAccountId: string | null;
}

export interface PsnProfileSyncResponse {
  onlineId: string;
  accountId: string;
  trophyLevel: number;
  platinum: number;
  gold: number;
  silver: number;
  bronze: number;
}

export interface GameImportPreviewResult {
  rows?: { name: string; action?: string }[];
  totalCount?: number;
  createCount?: number;
  updateCount?: number;
}

export interface PsnImportSummaryResponse {
  importedCount: number;
}

export interface LibraryExcelSheetResult {
  sheetName: string;
  rowCount?: number;
  importedCount?: number;
  updatedCount?: number;
}

export interface LibraryExcelPreviewResult {
  sheets: LibraryExcelSheetResult[];
  rows: { sheetName?: string; name?: string; action?: string }[];
  errors: string[];
}

export interface LibraryExcelImportResult {
  sheets: LibraryExcelSheetResult[];
  errors: string[];
}

@Injectable({ providedIn: 'root' })
export class LibraryImportService {
  private readonly http = inject(HttpClient);
  private readonly apiEndpoint = inject(ApiEndpointService);
  private readonly httpConfig = { withCredentials: true };

  getSteamStatus(): Observable<SteamStatusResponse> {
    return this.http.get<SteamStatusResponse>(
      this.apiEndpoint.url('steam/status'),
      this.httpConfig,
    );
  }

  previewSteam(identifier: string): Observable<SteamPreviewResponse> {
    return this.http.post<SteamPreviewResponse>(
      this.apiEndpoint.url('steam/preview'),
      { identifier },
      this.httpConfig,
    );
  }

  importSteam(identifier: string): Observable<SteamImportResponse> {
    return this.http.post<SteamImportResponse>(
      this.apiEndpoint.url('steam/import'),
      { identifier },
      this.httpConfig,
    );
  }

  getPsnStatus(): Observable<PsnStatusResponse> {
    return this.http.get<PsnStatusResponse>(
      this.apiEndpoint.url('imports/psn/status'),
      this.httpConfig,
    );
  }

  syncPsnProfile(onlineId: string): Observable<PsnProfileSyncResponse> {
    return this.http.post<PsnProfileSyncResponse>(
      this.apiEndpoint.url('imports/psn/sync-profile'),
      { onlineId },
      this.httpConfig,
    );
  }

  previewPsn(): Observable<GameImportPreviewResult> {
    return this.http.post<GameImportPreviewResult>(
      this.apiEndpoint.url('imports/psn/preview'),
      {},
      this.httpConfig,
    );
  }

  importPsn(): Observable<PsnImportSummaryResponse> {
    return this.http.post<PsnImportSummaryResponse>(
      this.apiEndpoint.url('imports/psn/import'),
      {},
      this.httpConfig,
    );
  }

  previewExcel(file: File): Observable<LibraryExcelPreviewResult> {
    const formData = new FormData();
    formData.append('file', file, file.name);
    return this.http.post<LibraryExcelPreviewResult>(
      this.apiEndpoint.url('imports/excel/preview'),
      formData,
      this.httpConfig,
    );
  }

  importExcel(file: File): Observable<LibraryExcelImportResult> {
    const formData = new FormData();
    formData.append('file', file, file.name);
    return this.http.post<LibraryExcelImportResult>(
      this.apiEndpoint.url('imports/excel/import'),
      formData,
      this.httpConfig,
    );
  }
}
