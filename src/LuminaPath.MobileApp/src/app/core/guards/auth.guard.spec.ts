import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { Observable, of } from 'rxjs';

import { AuthService } from '../auth/services/auth.service';
import { authChildGuard, authGuard } from './auth.guard';

describe('authGuard / authChildGuard', () => {
  let auth: jasmine.SpyObj<AuthService>;
  let router: jasmine.SpyObj<Router>;
  const route = {} as ActivatedRouteSnapshot;
  const state = {} as RouterStateSnapshot;

  beforeEach(() => {
    auth = jasmine.createSpyObj<AuthService>('AuthService', ['isLoggedIn']);
    router = jasmine.createSpyObj<Router>('Router', ['createUrlTree']);
    router.createUrlTree.and.returnValue({} as never);

    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: Router, useValue: router },
      ],
    });
  });

  it('allows authenticated users', (done) => {
    auth.isLoggedIn.and.returnValue(of(true));

    const result$ = TestBed.runInInjectionContext(
      () => authGuard(route, state) as Observable<boolean | UrlTree>,
    );

    result$.subscribe((result) => {
      expect(result).toBeTrue();
      expect(router.createUrlTree).not.toHaveBeenCalled();
      done();
    });
  });

  it('returns a login UrlTree for anonymous users', (done) => {
    const loginTree = {} as UrlTree;
    auth.isLoggedIn.and.returnValue(of(false));
    router.createUrlTree.and.returnValue(loginTree);

    const result$ = TestBed.runInInjectionContext(
      () => authChildGuard(route, state) as Observable<boolean | UrlTree>,
    );

    result$.subscribe((result) => {
      expect(result).toBe(loginTree);
      expect(router.createUrlTree).toHaveBeenCalledWith(['/auth/login']);
      done();
    });
  });
});
