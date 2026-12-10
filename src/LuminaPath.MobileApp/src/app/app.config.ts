import { ApplicationConfig, ErrorHandler, inject, isDevMode, provideAppInitializer, provideZonelessChangeDetection } from '@angular/core';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { provideServiceWorker } from '@angular/service-worker';
import { Capacitor } from '@capacitor/core';
import {
  RouteReuseStrategy,
  provideRouter,
  withPreloading,
} from '@angular/router';
import {
  IonicRouteStrategy,
  provideIonicAngular,
} from '@ionic/angular/standalone';
import {
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { routes } from '../app/app.routes';
import { cookieInterceptor } from './core/http/cookie.interceptor';
import { SelectivePreloadingStrategy } from './core/routing/selective-preloading.strategy';
import { GlobalErrorHandler } from './shared/services/global-error-handler';
import { RequestCache } from './shared/services/request-cache.service';

/** Upper bound on how long bootstrap will wait for the IndexedDB hydrate
 *  to land. On a healthy device the read is single-digit ms; this cap
 *  exists so a stuck IDB (rare: e.g. version-change blocked) cannot
 *  prevent the app from starting. The app still works fully without the
 *  hydrate — pages just don't paint cached data on first load. */
const CACHE_HYDRATE_TIMEOUT_MS = 1500;

async function hydrateRequestCache(): Promise<void> {
  const cache = inject(RequestCache);
  await Promise.race([
    cache.hydrate(),
    new Promise<void>((resolve) => setTimeout(resolve, CACHE_HYDRATE_TIMEOUT_MS)),
  ]);
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideRouter(routes, withPreloading(SelectivePreloadingStrategy)),
    provideAnimationsAsync(),
    { provide: RouteReuseStrategy, useClass: IonicRouteStrategy },
    provideHttpClient(withInterceptors([cookieInterceptor])),
    { provide: ErrorHandler, useClass: GlobalErrorHandler },
    // Pulls persisted view snapshots out of IndexedDB into RequestCache's
    // in-memory Map before any page mounts, so dashboard/statistic/library
    // can paint the last-known good state instantly on a cold launch.
    provideAppInitializer(hydrateRequestCache),
    provideIonicAngular(),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode() && !Capacitor.isNativePlatform(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
  ],
};
