import { HttpHandlerFn, HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { AuthService } from '../auth/services/auth.service';
import { cookieInterceptor } from './cookie.interceptor';

function setup() {
  const router = jasmine.createSpyObj<Router>('Router', ['navigate']);
  const authService = jasmine.createSpyObj<AuthService>('AuthService', ['clearSession']);
  TestBed.configureTestingModule({
    providers: [
      { provide: Router, useValue: router },
      { provide: AuthService, useValue: authService },
    ],
  });
  const invoke = (request: HttpRequest<unknown>, next: HttpHandlerFn) =>
    TestBed.runInInjectionContext(() => cookieInterceptor(request, next));
  return { router, authService, invoke };
}

describe('cookieInterceptor', () => {
  it('adds credentials to outgoing requests', (done) => {
    const { invoke } = setup();
    const request = new HttpRequest('GET', '/api/games');
    const next = jasmine.createSpy('next').and.callFake((handledRequest: HttpRequest<unknown>) => {
      expect(handledRequest.withCredentials).toBeTrue();
      return of({} as never);
    });

    invoke(request, next).subscribe(() => {
      expect(next).toHaveBeenCalled();
      done();
    });
  });

  it('adds the API client header to unsafe API requests', (done) => {
    const { invoke } = setup();
    const request = new HttpRequest('POST', '/api/quests', {});
    const next = jasmine.createSpy('next').and.callFake((handledRequest: HttpRequest<unknown>) => {
      expect(handledRequest.headers.get('X-Lumina-Client')).toBe('web');
      return of({} as never);
    });

    invoke(request, next).subscribe(() => {
      expect(next).toHaveBeenCalled();
      done();
    });
  });

  it('adds the API client header to prefixed API requests', (done) => {
    const { invoke } = setup();
    const request = new HttpRequest('DELETE', 'https://example.test/luminapath/api/quests/1');
    const next = jasmine.createSpy('next').and.callFake((handledRequest: HttpRequest<unknown>) => {
      expect(handledRequest.headers.get('X-Lumina-Client')).toBe('web');
      return of({} as never);
    });

    invoke(request, next).subscribe(() => {
      expect(next).toHaveBeenCalled();
      done();
    });
  });

  it('does not add the API client header to safe API requests', (done) => {
    const { invoke } = setup();
    const request = new HttpRequest('GET', '/api/quests');
    const next = jasmine.createSpy('next').and.callFake((handledRequest: HttpRequest<unknown>) => {
      expect(handledRequest.headers.has('X-Lumina-Client')).toBeFalse();
      return of({} as never);
    });

    invoke(request, next).subscribe(() => {
      expect(next).toHaveBeenCalled();
      done();
    });
  });

  it('clears session and redirects to login on protected 401 responses', (done) => {
    const { router, authService, invoke } = setup();
    const request = new HttpRequest('GET', '/api/games');
    const next = jasmine.createSpy('next').and.returnValue(throwError(() => ({ status: 401 })));

    invoke(request, next).subscribe({
      error: () => {
        expect(authService.clearSession).toHaveBeenCalled();
        expect(router.navigate).toHaveBeenCalledWith(['/auth/login']);
        done();
      },
    });
  });

  it('does not redirect or clear session on failed login requests', (done) => {
    const { router, authService, invoke } = setup();
    const request = new HttpRequest('POST', '/api/login?useCookies=true', {});
    const next = jasmine.createSpy('next').and.returnValue(throwError(() => ({ status: 401 })));

    invoke(request, next).subscribe({
      error: () => {
        expect(authService.clearSession).not.toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
        done();
      },
    });
  });
});
