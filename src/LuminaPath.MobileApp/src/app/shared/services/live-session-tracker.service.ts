import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SessionScope } from 'src/app/core/auth/services/session-scope.service';

export type LiveGameSession = {
  gameId: number;
  myGameId: number;
  gameName: string | null;
  startedAt: string;
  notes: string;
};

const STORAGE_PREFIX = 'luminapath.liveSession.games.v2:';

@Injectable({ providedIn: 'root' })
export class LiveSessionTrackerService {
  private readonly scope = inject(SessionScope);
  private readonly sessionsSignal = signal<readonly LiveGameSession[]>([]);
  readonly sessions = this.sessionsSignal.asReadonly();

  constructor() {
    this.refresh();
    this.scope.changed$.pipe(takeUntilDestroyed()).subscribe(() => {
      this.sessionsSignal.set([]);
      this.refresh();
    });

    const onStorage = (event: StorageEvent) => {
      const prefix = this.storagePrefix();
      if (prefix && (!event.key || event.key.startsWith(prefix))) this.refresh();
    };
    globalThis.addEventListener?.('storage', onStorage);
    inject(DestroyRef).onDestroy(() => globalThis.removeEventListener?.('storage', onStorage));
  }

  refresh(): void {
    const prefix = this.storagePrefix();
    if (!prefix) return;
    try {
      const storage = globalThis.localStorage;
      const sessions: LiveGameSession[] = [];
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (!key?.startsWith(prefix)) continue;
        const session = this.parseSession(Number(key.slice(prefix.length)), storage.getItem(key));
        if (session) sessions.push(session);
      }
      this.sessionsSignal.set(sessions.sort((a, b) => a.startedAt.localeCompare(b.startedAt)));
    } catch {
      // Keep any drafts held in memory for this session when storage is unavailable.
    }
  }

  get(gameId: number): LiveGameSession | null {
    return this.sessions().find((session) => session.gameId === gameId) ?? null;
  }

  start(session: LiveGameSession): void {
    this.writeSession(session);
  }

  updateNotes(gameId: number, notes: string): void {
    const session = this.get(gameId);
    if (session) this.writeSession({ ...session, notes });
  }

  clear(gameId: number | null | undefined): void {
    const prefix = this.storagePrefix();
    if (!gameId || !prefix || this.scope.offline()) return;
    this.sessionsSignal.update((sessions) => sessions.filter((session) => session.gameId !== gameId));
    try {
      globalThis.localStorage?.removeItem(prefix + gameId);
    } catch {
      // The draft was removed from memory.
    }
  }

  durationSeconds(session: Pick<LiveGameSession, 'startedAt'>, nowMs = Date.now()): number {
    const started = new Date(session.startedAt);
    return Number.isNaN(started.getTime()) ? 0 : Math.max(0, Math.floor((nowMs - started.getTime()) / 1000));
  }

  private writeSession(session: LiveGameSession): void {
    const prefix = this.storagePrefix();
    if (!prefix || this.scope.offline()) return;
    this.sessionsSignal.update((sessions) =>
      [...sessions.filter((item) => item.gameId !== session.gameId), session]
        .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    );
    try {
      globalThis.localStorage?.setItem(prefix + session.gameId, JSON.stringify(session));
    } catch {
      // The draft remains available in memory for this session.
    }
  }

  private parseSession(gameId: number, raw: string | null): LiveGameSession | null {
    if (!raw || !Number.isInteger(gameId) || gameId <= 0) return null;
    try {
      const session = JSON.parse(raw) as Partial<LiveGameSession> | null;
      const myGameId = session?.myGameId;
      const started = new Date(session?.startedAt ?? '');
      if (typeof myGameId !== 'number' || !Number.isInteger(myGameId) || myGameId <= 0 || Number.isNaN(started.getTime())) {
        return null;
      }
      return {
        gameId,
        myGameId,
        startedAt: started.toISOString(),
        gameName: session?.gameName?.trim() || null,
        notes: typeof session?.notes === 'string' ? session.notes : '',
      };
    } catch {
      return null;
    }
  }

  private storagePrefix(): string | null {
    const owner = this.scope.owner();
    return owner === null ? null : STORAGE_PREFIX + encodeURIComponent(owner) + ':';
  }
}
