import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonButton, IonIcon } from '@ionic/angular/standalone';
import { firstValueFrom } from 'rxjs';
import { DataExportService } from 'src/app/shared/services/data-export.service';
import { extractErrorMessage } from 'src/app/shared/utils/extract-error';
import { triggerDownload } from 'src/app/shared/utils/download-file';
import {
  GameImportPreviewItem,
  GameImportPreviewResult,
  LibraryExcelPreviewResult,
  LibraryImportService,
  PsnStatusResponse,
} from '../../services/library-import.service';

export type ImportSourceTab = 'steam' | 'excel' | 'psn';
export type PsnPreviewSortField = 'change' | 'title';

@Component({
  selector: 'app-library-import-card',
  templateUrl: './library-import-card.component.html',
  styleUrls: ['./library-import-card.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonButton, IonIcon],
})
export class LibraryImportCardComponent implements OnInit {
  private readonly importService = inject(LibraryImportService);
  private readonly dataExport = inject(DataExportService);

  readonly activeTab = signal<ImportSourceTab>('steam');
  readonly busy = signal(false);
  readonly message = signal('');
  readonly messageTone = signal<'neutral' | 'success' | 'error'>('neutral');

  // Steam state
  readonly steamConfigured = signal(false);
  readonly steamIdentifier = signal('');

  // Excel state
  readonly selectedExcelFile = signal<File | null>(null);
  readonly excelPreview = signal<LibraryExcelPreviewResult | null>(null);

  readonly canImportExcel = computed(() => {
    const preview = this.excelPreview();
    return !this.busy() && !!this.selectedExcelFile()
      && Number(preview?.createdLibraryItems ?? 0) + Number(preview?.updatedLibraryItems ?? 0) > 0;
  });

  // PSN state
  readonly psnStatus = signal<PsnStatusResponse>({
    configured: false,
    psnOnlineId: null,
    psnAccountId: null,
  });
  readonly psnOnlineId = signal('');
  readonly psnPreview = signal<GameImportPreviewResult | null>(null);
  readonly psnSortField = signal<PsnPreviewSortField>('change');
  readonly psnSortDirection = signal<'asc' | 'desc'>('asc');
  readonly expandedPsnRow = signal<number | null>(null);

  readonly psnLinked = computed(() => {
    const linked = this.psnStatus();
    return !!linked.psnAccountId && this.psnOnlineId().trim().toLowerCase() === linked.psnOnlineId?.toLowerCase();
  });

  readonly sortedPsnRows = computed<GameImportPreviewItem[]>(() => {
    const rows = this.psnPreview()?.rows ?? [];
    const field = this.psnSortField();
    const factor = this.psnSortDirection() === 'asc' ? 1 : -1;

    return [...rows].sort((left, right) => {
      if (field === 'change') {
        const rankDiff = this.getChangeSortOrder(left.changeType) - this.getChangeSortOrder(right.changeType);
        if (rankDiff !== 0) return rankDiff * factor;
      }

      const nameDiff = (left.name ?? '').localeCompare(right.name ?? '', undefined, { sensitivity: 'base' });
      if (nameDiff !== 0) return field === 'title' ? nameDiff * factor : nameDiff;
      return Number(left.rowNumber ?? 0) - Number(right.rowNumber ?? 0);
    });
  });

  ngOnInit(): void {
    void this.loadStatuses();
  }

  setTab(tab: ImportSourceTab): void {
    if (this.activeTab() === 'excel' && tab !== 'excel') {
      this.selectedExcelFile.set(null);
      this.excelPreview.set(null);
    }
    this.activeTab.set(tab);
    this.message.set('');
    this.messageTone.set('neutral');
  }

  async loadStatuses(): Promise<void> {
    try {
      const [steam, psn] = await Promise.all([
        firstValueFrom(this.importService.getSteamStatus()).catch(() => ({ configured: false })),
        firstValueFrom(this.importService.getPsnStatus()).catch(() => ({
          configured: false,
          psnOnlineId: null,
          psnAccountId: null,
        })),
      ]);
      this.steamConfigured.set(steam.configured);
      this.psnStatus.set(psn);
      if (psn.psnOnlineId) {
        this.psnOnlineId.set(psn.psnOnlineId);
      }
    } catch {
      // Status checks are best-effort on initial load.
    }
  }

  async previewSteam(): Promise<void> {
    const id = this.steamIdentifier().trim();
    if (!id || this.busy()) return;

    await this.runTask(async () => {
      const preview = await firstValueFrom(this.importService.previewSteam(id));
      this.setFeedback(`Found ${preview.gameCount} Steam game(s) ready to import.`, 'success');
    }, 'Could not preview Steam library.');
  }

  async importSteam(): Promise<void> {
    const id = this.steamIdentifier().trim();
    if (!id || this.busy()) return;

    await this.runTask(async () => {
      const response = await firstValueFrom(this.importService.importSteam(id));
      const total = response.result?.total ?? 0;
      this.setFeedback(response.message ?? `Imported ${total} Steam game(s).`, 'success');
    }, 'Could not import Steam library.');
  }

  onExcelFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0] ?? null;
    this.selectedExcelFile.set(file);
    this.excelPreview.set(null);
    this.message.set('');
  }

  async previewExcel(): Promise<void> {
    const file = this.selectedExcelFile();
    if (!file || this.busy()) return;

    await this.runTask(async () => {
      this.excelPreview.set(null);
      const preview = await firstValueFrom(this.importService.previewExcel(file));
      if (file !== this.selectedExcelFile()) return;
      this.excelPreview.set(preview);
      if (!Number(preview.rowsDetected)) {
        this.setFeedback('This workbook has no library rows to import.', 'neutral');
      }
    }, 'Could not preview Excel workbook.');
  }

  async importExcel(): Promise<void> {
    const file = this.selectedExcelFile();
    if (!file || !this.canImportExcel()) return;

    await this.runTask(async () => {
      const result = await firstValueFrom(this.importService.importExcel(file));
      this.excelPreview.set(null);
      const saved = Number(result.rowsImported ?? 0);
      const duplicates = Number(result.duplicateRows ?? 0);
      const summary = `Imported ${saved} ${saved === 1 ? 'row' : 'rows'}. Skipped ${duplicates} ${duplicates === 1 ? 'duplicate' : 'duplicates'}.`;
      const warning = (result.errors?.length ?? 0) > duplicates ? result.errors?.[0] : undefined;
      this.setFeedback(warning ? `${summary} ${warning}` : summary, warning ? 'error' : 'success');
    }, 'Could not import Excel workbook.');
  }

  async downloadExcelWorkbook(): Promise<void> {
    if (this.busy()) return;

    await this.runTask(async () => {
      const download = await firstValueFrom(this.dataExport.downloadLibraryWorkbook());
      triggerDownload(download.blob, download.fileName);
      this.setFeedback('Excel workbook downloaded.', 'success');
    }, 'Could not download Excel workbook.');
  }

  async syncPsnProfile(): Promise<void> {
    const onlineId = this.psnOnlineId().trim();
    if (!onlineId || this.busy()) return;

    await this.runTask(async () => {
      this.psnPreview.set(null);
      this.expandedPsnRow.set(null);
      const synced = await firstValueFrom(this.importService.syncPsnProfile(onlineId));
      this.psnOnlineId.set(synced.onlineId);
      this.psnStatus.set({
        configured: true,
        psnOnlineId: synced.onlineId,
        psnAccountId: synced.accountId,
      });
      this.setFeedback(`Linked PSN profile ${synced.onlineId}.`, 'success');
    }, 'Could not link PlayStation Network profile.');
  }

  async previewPsn(): Promise<void> {
    if (this.busy() || !this.psnLinked()) return;

    await this.runTask(async () => {
      this.psnPreview.set(null);
      this.expandedPsnRow.set(null);
      const preview = await firstValueFrom(this.importService.previewPsn());
      this.psnPreview.set(preview);
      const count = Number(preview.createdMyGames ?? 0) + Number(preview.updatedMyGames ?? 0);
      const unchanged = Number(preview.unchangedRows ?? 0);
      const duplicates = Number(preview.duplicateRows ?? 0);
      const message = `${count} PlayStation title(s) ready to import. ${unchanged} unchanged, ${duplicates} duplicate(s).`;
      this.setFeedback(message, preview.errors?.length ? 'error' : 'success');
    }, 'Could not preview PlayStation titles.');
  }

  togglePsnSort(field: PsnPreviewSortField): void {
    if (this.psnSortField() === field) {
      this.psnSortDirection.update((dir) => (dir === 'asc' ? 'desc' : 'asc'));
      return;
    }

    this.psnSortField.set(field);
    this.psnSortDirection.set('asc');
  }

  togglePsnRow(rowNumber: number | string | undefined): void {
    const id = Number(rowNumber ?? -1);
    this.expandedPsnRow.update((current) => (current === id ? null : id));
  }

  isPsnRowExpanded(rowNumber: number | string | undefined): boolean {
    return this.expandedPsnRow() === Number(rowNumber ?? -1);
  }

  psnChangeBadgeClass(changeType: string | undefined): string {
    switch ((changeType ?? '').toLowerCase()) {
      case 'new':
      case 'create':
        return 'psn-badge--new';
      case 'updated':
      case 'update':
        return 'psn-badge--updated';
      case 'duplicate':
        return 'psn-badge--duplicate';
      case 'error':
        return 'psn-badge--error';
      default:
        return 'psn-badge--unchanged';
    }
  }

  async importPsn(): Promise<void> {
    if (this.busy() || !this.psnLinked()) return;

    await this.runTask(async () => {
      const summary = await firstValueFrom(this.importService.importPsn());
      this.psnPreview.set(null);
      this.expandedPsnRow.set(null);
      const message = `Imported ${summary.importedCount} PlayStation title(s).`;
      const warning = summary.errors?.[0];
      this.setFeedback(warning ? `${message} ${warning}` : message, warning ? 'neutral' : 'success');
    }, 'Could not import PlayStation titles.');
  }

  private getChangeSortOrder(changeType: string | undefined): number {
    switch ((changeType ?? '').toLowerCase()) {
      case 'new':
      case 'create':
        return 0;
      case 'updated':
      case 'update':
        return 1;
      case 'error':
        return 2;
      case 'duplicate':
        return 3;
      case 'unchanged':
        return 4;
      default:
        return 5;
    }
  }

  private async runTask(work: () => Promise<void>, fallbackError: string): Promise<void> {
    this.busy.set(true);
    this.message.set('');
    this.messageTone.set('neutral');
    try {
      await work();
    } catch (error) {
      this.setFeedback(extractErrorMessage(error, fallbackError), 'error');
    } finally {
      this.busy.set(false);
    }
  }

  private setFeedback(text: string, tone: 'neutral' | 'success' | 'error'): void {
    this.message.set(text);
    this.messageTone.set(tone);
  }
}
