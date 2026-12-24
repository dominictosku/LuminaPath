import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { TestBed } from '@angular/core/testing';

import { Credentials } from '../models/user.model';
import { ApiEndpointService } from 'src/app/shared/services/api-endpoint.service';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: ApiEndpointService,
          useValue: {
            endpoint: () => '/api',
            url: (path: string) => `/api/${path}`,
          },
        },
      ],
    });

    service = TestBed.inject(AuthService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('does not authenticate the client when the API returns the Identity 2FA challenge', () => {
    let authenticated = true;
    let requiresTwoFactor = false;

    service.login(createCredentials()).subscribe((result) => {
      authenticated = result.authenticated;
      requiresTwoFactor = result.requiresTwoFactor;
    });

    const request = httpMock.expectOne('/api/login?useCookies=true&useSessionCookies=true');
    expect(request.request.method).toBe('POST');
    expect(request.request.withCredentials).toBe(true);

    request.flush(
      {
        title: 'Unauthorized',
        status: 401,
        detail: 'RequiresTwoFactor',
      },
      {
        status: 401,
        statusText: 'Unauthorized',
      }
    );

    expect(authenticated).toBe(false);
    expect(requiresTwoFactor).toBe(true);
    expect(service.isAuthenticated()).toBe(false);
  });

  it('keeps ordinary unauthorized login responses as failures', () => {
    let failed = false;

    service.login(createCredentials()).subscribe({
      next: () => expect.fail('Expected login to fail.'),
      error: () => {
        failed = true;
      },
    });

    const request = httpMock.expectOne('/api/login?useCookies=true&useSessionCookies=true');
    request.flush(
      {
        title: 'Unauthorized',
        status: 401,
        detail: 'Failed',
      },
      {
        status: 401,
        statusText: 'Unauthorized',
      }
    );

    expect(failed).toBe(true);
    expect(service.isAuthenticated()).toBe(false);
  });

  it('authenticates the client only after a completed login response', () => {
    let authenticated = false;
    let requiresTwoFactor = true;

    service.login(createCredentials({ twoFactorCode: '123456' })).subscribe((result) => {
      authenticated = result.authenticated;
      requiresTwoFactor = result.requiresTwoFactor;
    });

    const request = httpMock.expectOne('/api/login?useCookies=true&useSessionCookies=true');
    expect(request.request.body).toEqual(expect.objectContaining({
      email: 'user@example.com',
      password: 'Secret123!',
      twoFactorCode: '123456',
      twoFactorRecoveryCode: undefined,
    }));

    request.flush(null);

    expect(authenticated).toBe(true);
    expect(requiresTwoFactor).toBe(false);
    expect(service.isAuthenticated()).toBe(false);
  });

  it('requests a persistent Identity cookie only when opted in', async () => {
    const login = firstValueFrom(service.login(createCredentials(), true));
    const request = httpMock.expectOne('/api/login?useCookies=true&useSessionCookies=false');
    expect(request.request.withCredentials).toBe(true);
    request.flush(null);
    expect((await login).authenticated).toBe(true);
  });

  it('deduplicates concurrent isLoggedIn checks and caches verified sessions', async () => {
    const results: boolean[] = [];

    const first = firstValueFrom(service.isLoggedIn());
    const second = firstValueFrom(service.isLoggedIn());

    const infoReq = httpMock.expectOne('/api/manage/info');
    infoReq.flush({ email: 'user@example.com' });

    const rolesReq = httpMock.expectOne('/api/manage/roles');
    rolesReq.flush({ roles: ['Editor'] });

    results.push(...await Promise.all([first, second]));
    expect(results).toEqual([true, true]);
    expect(service.canEditCatalog()).toBe(true);

    // Subsequent navigation within TTL uses cached session with 0 HTTP requests.
    let cachedResult = false;
    service.isLoggedIn().subscribe((value) => {
      cachedResult = value;
    });
    expect(cachedResult).toBe(true);

    // clearSession forces a fresh verification next time.
    service.clearSession();
    expect(service.isAuthenticated()).toBe(false);
    service.isLoggedIn().subscribe();
    httpMock.expectOne('/api/manage/info').flush({}, { status: 401, statusText: 'Unauthorized' });
  });

  it('cancels an old role lookup before starting a new verification', async () => {
    const oldCheck = firstValueFrom(service.refreshSession());
    httpMock.expectOne('/api/manage/info').flush({ email: 'old@example.com' });
    const oldRoles = httpMock.expectOne('/api/manage/roles');

    service.clearSession();
    expect(oldRoles.cancelled).toBe(true);
    expect(await oldCheck).toBe(false);

    await verify('current@example.com', ['Editor']);
    expect(service.roles()).toEqual(['Editor']);
  });

  it('blocks session restoration until an unsuccessful logout is confirmed', async () => {
    await verify('user@example.com', []);
    const failedLogout = firstValueFrom(service.logout());
    httpMock.expectOne('/api/logout').error(new ProgressEvent('network error'));
    await expect(failedLogout).rejects.toBeDefined();

    expect(service.logoutPending()).toBe(true);
    expect(service.isAuthenticated()).toBe(false);
    expect(await firstValueFrom(service.isLoggedIn())).toBe(false);
    httpMock.expectNone('/api/manage/info');

    const retry = firstValueFrom(service.logout());
    httpMock.expectOne('/api/logout').flush(null, { status: 401, statusText: 'Unauthorized' });
    await retry;
    expect(service.logoutPending()).toBe(false);
  });

  it('restores a recently verified account offline without restoring roles', async () => {
    await verify('local@example.com', ['Administrator']);

    const offline = firstValueFrom(service.refreshSession());
    httpMock.expectOne('/api/manage/info').error(new ProgressEvent('network error'));
    expect(await offline).toBe(true);
    expect(service.offline()).toBe(true);
    expect(service.roles()).toEqual([]);

    const restored = firstValueFrom(service.refreshSession());
    httpMock.expectOne('/api/manage/info').flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(await restored).toBe(false);
    expect(service.isAuthenticated()).toBe(false);
  });

  async function verify(email: string, roles: string[]): Promise<void> {
    const check = firstValueFrom(service.refreshSession());
    httpMock.expectOne('/api/manage/info').flush({ email });
    httpMock.expectOne('/api/manage/roles').flush({ roles });
    expect(await check).toBe(true);
  }

  function createCredentials(overrides: Partial<Credentials> = {}): Credentials {
    const credentials = new Credentials();
    credentials.email = 'user@example.com';
    credentials.password = 'Secret123!';
    Object.assign(credentials, overrides);
    return credentials;
  }
});
