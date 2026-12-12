import { Injectable, signal } from '@angular/core';
import { Subject } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class SessionScope {
  private readonly ownerSignal = signal<string | null>(null);
  private readonly offlineSignal = signal(false);
  private readonly changes = new Subject<void>();

  readonly owner = this.ownerSignal.asReadonly();
  readonly offline = this.offlineSignal.asReadonly();
  readonly changed$ = this.changes.asObservable();

  open(owner: string, offline: boolean): void {
    const changed = this.owner() !== owner;
    this.ownerSignal.set(owner);
    this.offlineSignal.set(offline);
    if (changed) this.changes.next();
  }

  close(): void {
    this.ownerSignal.set(null);
    this.offlineSignal.set(false);
    this.changes.next();
  }
}
