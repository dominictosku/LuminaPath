import { Injectable, inject } from '@angular/core';
import { PreloadingStrategy, Route } from '@angular/router';
import { Observable, catchError, of } from 'rxjs';
import { SessionScope } from '../auth/services/session-scope.service';

/**
 * Preloads standard routes in the background while skipping heavy, rarely-visited
 * bundles explicitly marked with `data: { preload: false }` (e.g. Three.js skill-tree
 * and SignalR social views).
 */
@Injectable({ providedIn: 'root' })
export class SelectivePreloadingStrategy implements PreloadingStrategy {
  private readonly session = inject(SessionScope);

  preload(route: Route, load: () => Observable<unknown>): Observable<unknown> {
    if (route.data?.['preload'] === false || this.session.offline() || globalThis.navigator?.onLine === false) {
      return of(null);
    }
    return load().pipe(catchError(() => of(null)));
  }
}
