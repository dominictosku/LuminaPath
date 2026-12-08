import { inject } from '@angular/core';
import { CanActivateChildFn, CanActivateFn, Router, UrlTree } from '@angular/router';
import { AuthService } from '../auth/services/auth.service';
import { map, Observable } from 'rxjs';

function authorize(): Observable<boolean | UrlTree> {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth.isLoggedIn().pipe(
    map((isLoggedIn) => (isLoggedIn ? true : router.createUrlTree(['/auth/login']))),
  );
}

export const authGuard: CanActivateFn = () => authorize();
export const authChildGuard: CanActivateChildFn = () => authorize();
