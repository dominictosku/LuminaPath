import { inject } from '@angular/core';
import { CanActivateChildFn, CanActivateFn, Router, UrlTree } from '@angular/router';
import { AuthService } from '../auth/services/auth.service';
import { map, Observable } from 'rxjs';

function authorize(url: string): Observable<boolean | UrlTree> {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth.isLoggedIn().pipe(
    map((isLoggedIn) => {
      if (!isLoggedIn) return router.createUrlTree(['/auth/login']);
      if (auth.offline() && !isCachedRoute(url)) return router.createUrlTree(['/home']);
      return true;
    }),
  );
}

export function isCachedRoute(url: string): boolean {
  const path = url.split(/[?#]/, 1)[0];
  return path === '/' || path === '/home' || path === '/library' || path.startsWith('/library/')
    || path === '/discover' || path === '/statistic';
}

export const authGuard: CanActivateFn = (_, state) => authorize(state.url);
export const authChildGuard: CanActivateChildFn = (_, state) => authorize(state.url);
