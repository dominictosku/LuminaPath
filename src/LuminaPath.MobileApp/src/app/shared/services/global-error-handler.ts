import { ErrorHandler, Injectable, inject } from '@angular/core';

import { ErrorReporter } from './error-reporter.service';

/**
 * App-wide replacement for Angular's default ErrorHandler. Logs to the
 * console (same as the default) and pushes the error into ErrorReporter so
 * the ErrorBannerComponent can surface a recovery UI — important on mobile
 * where the console isn't visible.
 *
 * Wired in app.config.ts via { provide: ErrorHandler, useClass: GlobalErrorHandler }.
 */
@Injectable({ providedIn: 'root' })
export class GlobalErrorHandler implements ErrorHandler {
  private readonly reporter = inject(ErrorReporter);

  handleError(error: unknown): void {
    // Keep the default console.error trail intact for devs and crash reporters.
    // eslint-disable-next-line no-console
    console.error(error);

    // ErrorReporter updates a signal, which schedules Zoneless change detection
    // automatically even from uncaught promises or native event callbacks.
    // Wrapped in try/catch so a failing reporter can never re-trigger the
    // handler and cause an infinite loop.
    try {
      this.reporter.report(error);
    } catch {
      /* swallow — already logged above */
    }
  }
}
