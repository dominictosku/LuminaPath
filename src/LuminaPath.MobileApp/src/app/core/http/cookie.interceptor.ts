import { Injector, inject } from '@angular/core';
import {
  HttpRequest,
  HttpHandlerFn,
  HttpEvent,
  HttpErrorResponse,
  HttpInterceptorFn,
} from '@angular/common/http';
import { Observable, takeUntil, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { NavController } from '@ionic/angular/standalone';
import { AuthService } from '../auth/services/auth.service';
import { SessionScope } from '../auth/services/session-scope.service';

const LUMINA_CLIENT_HEADER = 'X-Lumina-Client';
const LUMINA_CLIENT_HEADER_VALUE = 'web';
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const cookieInterceptor: HttpInterceptorFn = (
  request: HttpRequest<unknown>,
  next: HttpHandlerFn
): Observable<HttpEvent<unknown>> => {
  const navigation = inject(NavController);
  const injector = inject(Injector);
  const session = inject(SessionScope);
  const path = requestPath(request.url);
  const isApi = isApiPath(path);
  const isAuthRequest = /\/api\/(login|logout|register)\/?$/.test(path)
    || (request.method === 'GET' && /\/api\/manage\/(info|roles)\/?$/.test(path));
  if (isApi && !isAuthRequest && session.offline()) {
    return throwError(() => new HttpErrorResponse({
      status: 0, url: request.url, error: { message: 'This action requires a connection.' },
    }));
  }
  let credentialsRequest = request.withCredentials
    ? request
    : request.clone({ withCredentials: true });

  if (shouldAddClientHeader(credentialsRequest)) {
    credentialsRequest = credentialsRequest.clone({
      setHeaders: { [LUMINA_CLIENT_HEADER]: LUMINA_CLIENT_HEADER_VALUE },
    });
  }

  const response$ = next(credentialsRequest);
  if (!isApi || isAuthRequest) return response$;
  return response$.pipe(
    takeUntil(session.changed$),
    catchError((error) => {
      if (error.status === 401) {
        injector.get(AuthService, null)?.clearSession();
        void navigation.navigateRoot(['/auth/login'], { replaceUrl: true });
      }
      return throwError(() => error);
    })
  );
};

function shouldAddClientHeader(request: HttpRequest<unknown>): boolean {
  return UNSAFE_METHODS.has(request.method.toUpperCase())
    && isApiPath(requestPath(request.url))
    && !request.headers.has(LUMINA_CLIENT_HEADER);
}

function requestPath(url: string): string {
  try {
    const baseUrl = globalThis.location?.origin ?? 'http://localhost';
    return new URL(url, baseUrl).pathname;
  } catch {
    return url.split(/[?#]/, 1)[0];
  }
}

function isApiPath(path: string): boolean {
  return path.endsWith('/api') || path.includes('/api/');
}
