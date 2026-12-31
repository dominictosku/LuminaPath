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

    importService.previewSteam.mockReturnValue(of({
      profile: { steamId: '123', personaName: 'Demo' },
      gameCount: 87,
      games: Array.from({ length: 12 }, (_, i) => ({ appId: i + 1, name: 'Sample ' + i, playtimeMinutes: 90 })),
    }));
    component.steamIdentifier.set('my-steam');
    await component.previewSteam();

    expect(importService.previewSteam).toHaveBeenCalledWith('my-steam');
    expect(component.message()).toContain('87 Steam game(s)');
  });

  it('reports zero when Steam returns an empty library', async () => {
    importService.previewSteam.mockReturnValue(of({
      profile: { steamId: '123', personaName: 'Demo' },
      gameCount: 0,
      games: [],
    }));
    component.steamIdentifier.set('123');
    await component.previewSteam();

    expect(component.message()).toContain('0 Steam game(s)');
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

  it('shows valid PSN rows and skipped title warnings separately', async () => {
    component.setTab('psn');
    importService.previewPsn.mockReturnValue(of({
      rowsDetected: 4, createdMyGames: 1, updatedMyGames: 1, unchangedRows: 1, duplicateRows: 1, errors: ['Missing title ID'],
    }));
    await component.previewPsn();
    expect(component.message()).toContain('2 PlayStation title(s) ready to import');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Missing title ID');
    importService.importPsn.mockReturnValue(of({ importedCount: 2, errors: ['Missing title ID'] }));
    await component.importPsn();
    expect(component.message()).toContain('Imported 2 PlayStation title(s). Missing title ID');
    expect(component.messageTone()).toBe('neutral');
  });

  it('sorts PSN preview entries by change and expands a clicked row to show field diffs', async () => {
    component.setTab('psn');
    importService.previewPsn.mockReturnValue(of({
      rowsDetected: 3,
      createdMyGames: 1,
      updatedMyGames: 1,
      unchangedRows: 1,
      duplicateRows: 0,
      rows: [
        { rowNumber: 1, name: 'Astro Bot', changeType: 'Unchanged', externalId: 'NPWR-1', changes: [] },
        {
          rowNumber: 2,
          name: 'Elden Ring',
          changeType: 'Updated',
          externalId: 'PPSA-2',
          changes: [{ scope: 'Library', field: 'Tracked hours', previousValue: '40 h', newValue: '47.25 h' }],
        },
        {
          rowNumber: 3,
          name: 'Returnal',
          changeType: 'New',
          externalId: 'PPSA-3',
          changes: [{ scope: 'Game', field: 'Title', previousValue: null, newValue: 'Returnal' }],
        },
      ],
      errors: [],
    }));

    await component.previewPsn();
    expect(component.sortedPsnRows().map((r) => r.name)).toEqual(['Returnal', 'Elden Ring', 'Astro Bot']);

    component.togglePsnSort('change');
    expect(component.sortedPsnRows().map((r) => r.name)).toEqual(['Astro Bot', 'Elden Ring', 'Returnal']);

    component.togglePsnRow(2);
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Tracked hours');
    expect(text).toContain('40 h');
    expect(text).toContain('47.25 h');
  });

  it('does not import the saved PSN account while a different online ID is entered', async () => {
    component.psnOnlineId.set('DifferentPlayer');
    await component.previewPsn();
    await component.importPsn();
    expect(importService.previewPsn).not.toHaveBeenCalled();
    expect(importService.importPsn).not.toHaveBeenCalled();
  });

  it('only imports a previewed file with valid rows and reports saved counts', async () => {
    const file = new File(['library'], 'Library.xlsx');
    component.selectedExcelFile.set(file);
    await component.importExcel();
    expect(importService.importExcel).not.toHaveBeenCalled();

    importService.previewExcel.mockReturnValue(of({ rowsDetected: 1, errors: ['Missing name'] }));
    await component.previewExcel();
    expect(component.canImportExcel()).toBe(false);

    importService.previewExcel.mockReturnValue(of({ rowsDetected: 3, createdLibraryItems: 1, updatedLibraryItems: 1, duplicateRows: 1 }));
    await component.previewExcel();
    expect(component.canImportExcel()).toBe(true);
    importService.importExcel.mockReturnValue(of({ rowsImported: 2, duplicateRows: 1 }));
    await component.importExcel();
    expect(importService.importExcel).toHaveBeenCalledWith(file);
    expect(component.message()).toContain('Imported 2 rows. Skipped 1 duplicate.');
    expect(component.canImportExcel()).toBe(false);
  });

  it('discards the preview when the selected workbook changes', async () => {
    component.selectedExcelFile.set(new File(['first'], 'First.xlsx'));
    importService.previewExcel.mockReturnValue(of({ rowsDetected: 1, createdLibraryItems: 1 }));
    await component.previewExcel();
    component.onExcelFileSelected({ target: { files: [new File(['second'], 'Second.xlsx')] } } as unknown as Event);
    expect(component.canImportExcel()).toBe(false);
    expect(component.excelPreview()).toBeNull();
  });
});
