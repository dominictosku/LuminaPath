import { SpyObj, createSpyObj } from 'src/app/testing/vitest-helpers';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { provideRouter, Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { of, throwError } from 'rxjs';

import { Credentials } from '../../models/user.model';
import { AuthService, LoginResult } from '../../services/auth.service';
import { ApiEndpointService } from 'src/app/shared/services/api-endpoint.service';
import { LoginPage } from './login.page';

describe('LoginPage', () => {
  let component: LoginPage;
  let fixture: ComponentFixture<LoginPage>;
  let authService: SpyObj<AuthService>;
  let navigateSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    authService = createSpyObj<AuthService>([
      'login',
      'logoutPending',
      'clearSession',
      'getLoginBlockedReason',
    ]);
    // Default: no special block reason — the inactive-account test
    // overrides this. Keeps existing happy-path tests untouched.
    authService.getLoginBlockedReason.mockReturnValue(null);

    await TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authService },
        {
          provide: ApiEndpointService,
          useValue: {
            endpoint: () => '/api',
            setEndpoint: (value: string) => value,
            resetEndpoint: () => '/api',
          },
        },
      ],
    }).compileComponents();

    authService.login.mockReturnValue(of(loginResult({ authenticated: true })));
    navigateSpy = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(LoginPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('keeps web sign-in session-only', async () => {
    expect(fixture.nativeElement.querySelector('[name="keepSignedIn"]')).toBeNull();
    component.credentials.email = 'user@example.com';
    component.credentials.password = 'Secret123!';
    await component.login();
    expect(authService.login.mock.lastCall![1]).toBe(false);
  });

  it('keeps the Android opt-in through the authenticator challenge', async () => {
    const platform = vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
    const android = TestBed.createComponent(LoginPage);
    platform.mockRestore();
    android.detectChanges();
    await android.whenStable();
    const checkbox: HTMLInputElement = android.nativeElement.querySelector('[name="keepSignedIn"]');
    expect(checkbox.checked).toBe(false);
    checkbox.click();
    const login = android.componentInstance;
    login.credentials.email = 'user@example.com';
    login.credentials.password = 'Secret123!';
    authService.login.mockReturnValueOnce(of(loginResult({ requiresTwoFactor: true })));
    await login.login();
    expect(authService.login.mock.lastCall![1]).toBe(true);
    android.detectChanges();
    login.twoFactorCode = '123456';
    await login.login();
    expect(authService.login.mock.lastCall![1]).toBe(true);
    expect(login.keepSignedIn).toBe(false);
  });

  it('keeps the user on the login page when 2FA is required', async () => {
    authService.login.mockReturnValue(of(loginResult({ requiresTwoFactor: true })));
    component.credentials.email = 'user@example.com';
    component.credentials.password = 'Secret123!';

    await component.login();

    expect(component.twoFactorRequired).toBe(true);
    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it('submits a normalized authenticator code for the second step', async () => {
    component.twoFactorRequired = true;
    component.credentials.email = 'user@example.com';
    component.credentials.password = 'Secret123!';
    component.twoFactorCode = '123 456';

    await component.login();

    const payload = authService.login.mock.lastCall![0] as Credentials;
    expect(payload.twoFactorCode).toBe('123456');
    expect(payload.twoFactorRecoveryCode).toBeUndefined();
    expect(navigateSpy).toHaveBeenCalledWith(['/home'], expect.objectContaining({ replaceUrl: true }));
  });

  it('submits a normalized recovery code when recovery mode is selected', async () => {
    component.twoFactorRequired = true;
    component.useRecoveryCode = true;
    component.credentials.email = 'user@example.com';
    component.credentials.password = 'Secret123!';
    component.recoveryCode = 'abcd efgh';

    await component.login();

    const payload = authService.login.mock.lastCall![0] as Credentials;
    expect(payload.twoFactorCode).toBeUndefined();
    expect(payload.twoFactorRecoveryCode).toBe('abcdefgh');
  });

  it('shows the awaiting-approval message when the backend reports an inactive account', async () => {
    const inactiveError = new HttpErrorResponse({
      status: 401,
      statusText: 'Unauthorized',
      headers: new HttpHeaders({ 'X-Login-Blocked-Reason': 'InactiveAccount' }),
    });
    authService.login.mockReturnValue(throwError(() => inactiveError));
    authService.getLoginBlockedReason.mockReturnValue('InactiveAccount');

    component.credentials.email = 'pending@example.com';
    component.credentials.password = 'StrongP@ssw0rd';

    await component.login();

    expect(component.errorMessage).toContain('awaiting administrator approval');
    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it('falls back to the generic message when no block reason is signalled', async () => {
    authService.login.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401 })));
    authService.getLoginBlockedReason.mockReturnValue(null);

    component.credentials.email = 'someone@example.com';
    component.credentials.password = 'wrong-password';

    await component.login();

    expect(component.errorMessage).toContain('Login failed');
  });

  function loginResult(overrides: Partial<LoginResult>): LoginResult {
    return {
      authenticated: false,
      requiresTwoFactor: false,
      ...overrides,
    };
  }
});
