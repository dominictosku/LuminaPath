import { SpyObj, createSpyObj } from 'src/app/testing/vitest-helpers';
import { HttpHandlerFn, HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { firstValueFrom, of, throwError } from 'rxjs';
import { AuthService } from '../auth/services/auth.service';
import { cookieInterceptor } from './cookie.interceptor';

function setup() {
  const router = createSpyObj<Router>(['navigate']);
  const authService = createSpyObj<AuthService>(['clearSession']);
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
  it('adds credentials to outgoing requests', async () => {
    const { invoke } = setup();
    const request = new HttpRequest('GET', '/api/games');
    const next = vi.fn().mockImplementation((handledRequest: HttpRequest<unknown>) => {
      expect(handledRequest.withCredentials).toBe(true);
      return of({} as never);
    });

    await firstValueFrom(invoke(request, next));
    expect(next).toHaveBeenCalled();
  });

  it('adds the API client header to unsafe API requests', async () => {
    const { invoke } = setup();
    const request = new HttpRequest('POST', '/api/quests', {});
    const next = vi.fn().mockImplementation((handledRequest: HttpRequest<unknown>) => {
      expect(handledRequest.headers.get('X-Lumina-Client')).toBe('web');
      return of({} as never);
    });

    await firstValueFrom(invoke(request, next));
    expect(next).toHaveBeenCalled();
  });

  it('adds the API client header to prefixed API requests', async () => {
    const { invoke } = setup();
    const request = new HttpRequest('DELETE', 'https://example.test/luminapath/api/quests/1');
    const next = vi.fn().mockImplementation((handledRequest: HttpRequest<unknown>) => {
      expect(handledRequest.headers.get('X-Lumina-Client')).toBe('web');
      return of({} as never);
    });

    await firstValueFrom(invoke(request, next));
    expect(next).toHaveBeenCalled();
  });

  it('does not add the API client header to safe API requests', async () => {
    const { invoke } = setup();
    const request = new HttpRequest('GET', '/api/quests');
    const next = vi.fn().mockImplementation((handledRequest: HttpRequest<unknown>) => {
      expect(handledRequest.headers.has('X-Lumina-Client')).toBe(false);
      return of({} as never);
    });

    await firstValueFrom(invoke(request, next));
    expect(next).toHaveBeenCalled();
  });

  it('clears session and redirects to login on protected 401 responses', async () => {
    const { router, authService, invoke } = setup();
    const request = new HttpRequest('GET', '/api/games');
    const next = vi.fn().mockReturnValue(throwError(() => ({ status: 401 })));

    await expect(firstValueFrom(invoke(request, next))).rejects.toEqual({ status: 401 });
    expect(authService.clearSession).toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/auth/login']);
  });

  it('does not redirect or clear session on failed login requests', async () => {
    const { router, authService, invoke } = setup();
    const request = new HttpRequest('POST', '/api/login?useCookies=true', {});
    const next = vi.fn().mockReturnValue(throwError(() => ({ status: 401 })));

    await expect(firstValueFrom(invoke(request, next))).rejects.toEqual({ status: 401 });
    expect(authService.clearSession).not.toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
  });
});
