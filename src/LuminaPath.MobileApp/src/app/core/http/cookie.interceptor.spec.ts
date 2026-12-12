import { createSpyObj } from 'src/app/testing/vitest-helpers';
import { HttpHandlerFn, HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { NavController } from '@ionic/angular/standalone';
import { firstValueFrom, of, throwError } from 'rxjs';
import { AuthService } from '../auth/services/auth.service';
import { SessionScope } from '../auth/services/session-scope.service';
import { cookieInterceptor } from './cookie.interceptor';

function setup() {
  const router = createSpyObj<NavController>(['navigateRoot']);
  const authService = createSpyObj<AuthService>(['clearSession']);
  TestBed.configureTestingModule({
    providers: [
      { provide: NavController, useValue: router },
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
    expect(router.navigateRoot).toHaveBeenCalledWith(['/auth/login'], { replaceUrl: true });
  });

  it('does not redirect or clear session on failed login requests', async () => {
    const { router, authService, invoke } = setup();
    const request = new HttpRequest('POST', '/api/login?useCookies=true', {});
    const next = vi.fn().mockReturnValue(throwError(() => ({ status: 401 })));

    await expect(firstValueFrom(invoke(request, next))).rejects.toEqual({ status: 401 });
    expect(authService.clearSession).not.toHaveBeenCalled();
    expect(router.navigateRoot).not.toHaveBeenCalled();
  });

  it('blocks feature writes and account updates in read-only mode', async () => {
    const { invoke } = setup();
    TestBed.inject(SessionScope).open('known-account', true);
    const next = vi.fn();

    await expect(firstValueFrom(invoke(new HttpRequest('POST', '/api/games', {}), next))).rejects.toMatchObject({ status: 0 });
    await expect(firstValueFrom(invoke(new HttpRequest('POST', '/api/manage/info', {}), next))).rejects.toMatchObject({ status: 0 });
    expect(next).not.toHaveBeenCalled();
  });
});
