import { Injectable } from '@angular/core';

import type { LibraryFilterPreset, LibraryFilterState } from '../models/library-filter.model';

const STORAGE_PREFIX = 'luminapath.library.presets.v1';

@Injectable({ providedIn: 'root' })
export class LibraryFilterPresetService {
  load(mediaModeId: string): LibraryFilterPreset[] {
    try {
      const raw = globalThis.localStorage?.getItem(this.storageKey(mediaModeId));
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.filter((item): item is LibraryFilterPreset => this.isPreset(item))
        : [];
    } catch {
      return [];
    }
  }

  upsert(
    mode: { id: string; label: string },
    current: LibraryFilterPreset[],
    input: string,
    filters: LibraryFilterState,
  ): LibraryFilterPreset[] {
    const name = input.trim() || `${mode.label} view ${current.length + 1}`;
    const preset = {
      ...filters,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      mediaModeId: mode.id,
    };
    const updated = [preset, ...current.filter(item => item.name !== name)].slice(0, 8);
    this.save(mode.id, updated);
    return updated;
  }

  save(mediaModeId: string, presets: LibraryFilterPreset[]): void {
    try {
      globalThis.localStorage?.setItem(this.storageKey(mediaModeId), JSON.stringify(presets));
    } catch {
      /* ignore storage quota or privacy mode errors */
    }
  }

  private storageKey(mediaModeId: string): string {
    return `${STORAGE_PREFIX}.${mediaModeId}`;
  }

  private isPreset(value: unknown): value is LibraryFilterPreset {
    return !!value
      && typeof value === 'object'
      && 'name' in value
      && typeof (value as { name: unknown }).name === 'string';
  }
}
