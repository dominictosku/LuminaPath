import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ApiEndpointService } from 'src/app/shared/services/api-endpoint.service';
import { LibraryImportService } from './library-import.service';

describe('LibraryImportService', () => {
  let service: LibraryImportService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: ApiEndpointService,
          useValue: { url: (path: string) => `https://api.example.test/api/${path}` },
        },
      ],
    });
    service = TestBed.inject(LibraryImportService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('fetches Steam and PSN status endpoints with credentials', () => {
    service.getSteamStatus().subscribe((res) => expect(res.configured).toBe(true));
    const steamReq = httpMock.expectOne('https://api.example.test/api/steam/status');
    expect(steamReq.request.method).toBe('GET');
    expect(steamReq.request.withCredentials).toBe(true);
    steamReq.flush({ configured: true });

    service.getPsnStatus().subscribe((res) => expect(res.psnOnlineId).toBe('PlayerOne'));
    const psnReq = httpMock.expectOne('https://api.example.test/api/imports/psn/status');
    expect(psnReq.request.method).toBe('GET');
    expect(psnReq.request.withCredentials).toBe(true);
    psnReq.flush({ configured: true, psnOnlineId: 'PlayerOne', psnAccountId: 'acc-1' });
  });

  it('posts Excel workbook as multipart FormData for preview and import', () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'library.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    service.previewExcel(file).subscribe((res) => expect(res.sheets?.length).toBe(1));
    const previewReq = httpMock.expectOne('https://api.example.test/api/imports/excel/preview');
    expect(previewReq.request.method).toBe('POST');
    expect(previewReq.request.body instanceof FormData).toBe(true);
    previewReq.flush({ sheets: [{ sheetName: 'Games' }], rows: [], errors: [] });

    service.importExcel(file).subscribe((res) => expect(res.errors?.length).toBe(0));
    const importReq = httpMock.expectOne('https://api.example.test/api/imports/excel/import');
    expect(importReq.request.method).toBe('POST');
    importReq.flush({ sheets: [{ sheetName: 'Games' }], errors: [] });
  });
});
