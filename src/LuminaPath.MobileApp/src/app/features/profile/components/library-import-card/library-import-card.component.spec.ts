import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { DataExportService } from 'src/app/shared/services/data-export.service';
import { createSpyObj, flushMicrotasks, SpyObj } from 'src/app/testing/vitest-helpers';
import { LibraryImportService } from '../../services/library-import.service';
import { LibraryImportCardComponent } from './library-import-card.component';

describe('LibraryImportCardComponent', () => {
  let fixture: ComponentFixture<LibraryImportCardComponent>;
  let component: LibraryImportCardComponent;
  let importService: SpyObj<LibraryImportService>;
  let dataExport: SpyObj<DataExportService>;

  beforeEach(async () => {
    importService = createSpyObj<LibraryImportService>([
      'getSteamStatus',
      'previewSteam',
      'importSteam',
      'getPsnStatus',
      'syncPsnProfile',
      'previewPsn',
      'importPsn',
      'previewExcel',
      'importExcel',
    ]);
    importService.getSteamStatus.mockReturnValue(of({ configured: true }));
    importService.getPsnStatus.mockReturnValue(of({
      configured: true,
      psnOnlineId: 'DomPSN',
      psnAccountId: 'acc-9',
    }));

    dataExport = createSpyObj<DataExportService>(['downloadLibraryWorkbook']);

    await TestBed.configureTestingModule({
      imports: [LibraryImportCardComponent],
      providers: [
        { provide: LibraryImportService, useValue: importService },
        { provide: DataExportService, useValue: dataExport },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(LibraryImportCardComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await flushMicrotasks();
  });

  it('loads Steam and PSN statuses on init and previews Steam libraries', async () => {
    expect(component.steamConfigured()).toBe(true);
    expect(component.psnOnlineId()).toBe('DomPSN');

    importService.previewSteam.mockReturnValue(of({ steamId: '123', totalGames: 42 }));
    component.steamIdentifier.set('my-steam');
    await component.previewSteam();

    expect(importService.previewSteam).toHaveBeenCalledWith('my-steam');
    expect(component.message()).toContain('42 Steam game(s)');
    expect(component.messageTone()).toBe('success');
  });

  it('switches tabs and imports PSN titles', async () => {
    component.setTab('psn');
    expect(component.activeTab()).toBe('psn');

    importService.importPsn.mockReturnValue(of({ importedCount: 15 }));
    await component.importPsn();

    expect(importService.importPsn).toHaveBeenCalled();
    expect(component.message()).toContain('15 PlayStation title(s)');
  });
});
