import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonButton, IonIcon } from '@ionic/angular/standalone';
import { firstValueFrom } from 'rxjs';
import { DataExportService } from 'src/app/shared/services/data-export.service';
import { extractErrorMessage } from 'src/app/shared/utils/extract-error';
import { triggerDownload } from 'src/app/shared/utils/download-file';
import {
  GameImportPreviewResult,
  LibraryExcelPreviewResult,
  LibraryImportService,
  PsnStatusResponse,
  SteamPreviewResponse,
} from '../../services/library-import.service';

export type ImportSourceTab = 'steam' | 'excel' | 'psn';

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
  readonly steamPreview = signal<SteamPreviewResponse | null>(null);

  // Excel state
  readonly selectedExcelFile = signal<File | null>(null);
  readonly excelPreview = signal<LibraryExcelPreviewResult | null>(null);

  // PSN state
  readonly psnStatus = signal<PsnStatusResponse>({
    configured: false,
    psnOnlineId: null,
    psnAccountId: null,
  });
  readonly psnOnlineId = signal('');
  readonly psnPreview = signal<GameImportPreviewResult | null>(null);

  ngOnInit(): void {
    void this.loadStatuses();
  }

  setTab(tab: ImportSourceTab): void {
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
      this.steamPreview.set(preview);
      const count = preview.totalGames ?? preview.games?.length ?? 0;
      this.setFeedback(`Found ${count} Steam game(s) ready to import.`, 'success');
    }, 'Could not preview Steam library.');
  }

  async importSteam(): Promise<void> {
    const id = this.steamIdentifier().trim();
    if (!id || this.busy()) return;

    await this.runTask(async () => {
      const response = await firstValueFrom(this.importService.importSteam(id));
      const total = response.result?.total ?? 0;
      this.steamPreview.set(null);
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
      const preview = await firstValueFrom(this.importService.previewExcel(file));
      this.excelPreview.set(preview);
      if (preview.errors?.length) {
        this.setFeedback(preview.errors[0], 'error');
      } else {
        this.setFeedback(`Preview ready: ${preview.rows?.length ?? 0} row(s) across ${preview.sheets?.length ?? 0} sheet(s).`, 'success');
      }
    }, 'Could not preview Excel workbook.');
  }

  async importExcel(): Promise<void> {
    const file = this.selectedExcelFile();
    if (!file || this.busy()) return;

    await this.runTask(async () => {
      const result = await firstValueFrom(this.importService.importExcel(file));
      this.excelPreview.set(null);
      if (result.errors?.length) {
        this.setFeedback(result.errors[0], 'error');
      } else {
        this.setFeedback(`Imported workbook (${result.sheets?.length ?? 0} sheet(s) processed).`, 'success');
      }
    }, 'Could not import Excel workbook.');
  }

  async downloadExcelTemplate(): Promise<void> {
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
      const synced = await firstValueFrom(this.importService.syncPsnProfile(onlineId));
      this.psnStatus.set({
        configured: true,
        psnOnlineId: synced.onlineId,
        psnAccountId: synced.accountId,
      });
      this.setFeedback(`Linked PSN profile ${synced.onlineId}.`, 'success');
    }, 'Could not link PlayStation Network profile.');
  }

  async previewPsn(): Promise<void> {
    if (this.busy()) return;

    await this.runTask(async () => {
      const preview = await firstValueFrom(this.importService.previewPsn());
      this.psnPreview.set(preview);
      const count = preview.totalCount ?? preview.rows?.length ?? 0;
      this.setFeedback(`Found ${count} PlayStation title(s) ready to import.`, 'success');
    }, 'Could not preview PlayStation titles.');
  }

  async importPsn(): Promise<void> {
    if (this.busy()) return;

    await this.runTask(async () => {
      const summary = await firstValueFrom(this.importService.importPsn());
      this.psnPreview.set(null);
      this.setFeedback(`Imported ${summary.importedCount} PlayStation title(s).`, 'success');
    }, 'Could not import PlayStation titles.');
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
