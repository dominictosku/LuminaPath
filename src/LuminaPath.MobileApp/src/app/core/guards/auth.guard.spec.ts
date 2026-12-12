import { SpyObj, createSpyObj } from 'src/app/testing/vitest-helpers';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { firstValueFrom, Observable, of } from 'rxjs';

import { AuthService } from '../auth/services/auth.service';
import { authChildGuard, authGuard } from './auth.guard';

describe('authGuard / authChildGuard', () => {
  let auth: SpyObj<AuthService>;
  let router: SpyObj<Router>;
  const route = {} as ActivatedRouteSnapshot;
  const state = { url: '/home' } as RouterStateSnapshot;

  beforeEach(() => {
    auth = createSpyObj<AuthService>(['isLoggedIn', 'offline']);
    router = createSpyObj<Router>(['createUrlTree']);
    router.createUrlTree.mockReturnValue({} as never);

    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: Router, useValue: router },
      ],
    });
  });

  it('allows authenticated users', async () => {
    auth.isLoggedIn.mockReturnValue(of(true));

    const result$ = TestBed.runInInjectionContext(
      () => authGuard(route, state) as Observable<boolean | UrlTree>,
    );

    const result = await firstValueFrom(result$);
    expect(result).toBe(true);
    expect(router.createUrlTree).not.toHaveBeenCalled();
  });

  it('returns a login UrlTree for anonymous users', async () => {
    const loginTree = {} as UrlTree;
    auth.isLoggedIn.mockReturnValue(of(false));
    router.createUrlTree.mockReturnValue(loginTree);

    const result$ = TestBed.runInInjectionContext(
      () => authChildGuard(route, state) as Observable<boolean | UrlTree>,
    );

    const result = await firstValueFrom(result$);
    expect(result).toBe(loginTree);
    expect(router.createUrlTree).toHaveBeenCalledWith(['/auth/login']);
  });
});
