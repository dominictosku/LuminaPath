import { canEditCatalog, Credentials, hasAdminRole, User } from '../models/user.model';
import { catchError, defaultIfEmpty, defer, finalize, from, map, Observable, of, shareReplay, Subject, switchMap, takeUntil, tap, throwError, timeout, TimeoutError } from 'rxjs';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { ApiEndpointService } from 'src/app/shared/services/api-endpoint.service';
import { SessionScope } from './session-scope.service';
import { RequestCache } from 'src/app/shared/services/request-cache.service';

export interface LoginResult {
  authenticated: boolean;
  requiresTwoFactor: boolean;
}

/**
 * Specific block reasons the backend can signal on a 401 from /api/login
 * via the `X-Login-Blocked-Reason` response header. Stays a string union
 * so unknown reasons surface as `null` and the UI falls back to its
 * generic message — that way a future backend reason can ship without
 * coordinated SPA changes.
 */
export type LoginBlockedReason = 'InactiveAccount';

const VERIFIED_ACCOUNT_KEY = 'luminapath.verified-account.v1';
const OFFLINE_ACCESS_MS = 24 * 60 * 60_000;
const AUTH_REQUEST_TIMEOUT_MS = 8_000;

interface VerifiedAccount {
  endpoint: string;
  email: string;
  verifiedAt: number;
}

const LOGIN_BLOCKED_REASON_HEADER = 'X-Login-Blocked-Reason';
const KNOWN_LOGIN_BLOCKED_REASONS: readonly LoginBlockedReason[] = ['InactiveAccount'];

export interface RegisterResult {
  /**
   * True when the server confirmed the account was created. The backend's
   * /api/register returns 200 OK on success regardless of whether the
   * admin-approval gate is on — callers should still show the
   * "awaiting approval" copy when they know that flag is enabled (we
   * can't detect it from the response).
   */
  created: boolean;
  /**
   * Validation errors keyed by field — surfaced verbatim from
   * Identity's ValidationProblemDetails (e.g. `Email`, `Password`).
   * Empty array when the call succeeded.
   */
  errors: RegisterFieldError[];
}

export interface RegisterFieldError {
  field: string;
  message: string;
}

interface IdentityLoginResponse {
  requiresTwoFactor?: boolean;
}

/** Shape Identity's /register returns for validation problems. */
interface IdentityValidationProblem {
  errors?: Record<string, string[]>;
}

/**
 * Loose shape of the `/manage/info` response. ASP.NET Core Identity's
 * default `InfoResponse` exposes email + isEmailConfirmed; we accept any
 * extras the server may add.
 */
interface UserInfoResponse {
  userName?: string;
  email?: string;
  age?: number;
  [key: string]: unknown;
}

/**
 * Shape of `/api/manage/roles`. The backend returns a `Roles` array
 * (System.Text.Json camel-cases this to `roles` by default but accept
 * both for safety in case the server is reconfigured).
 */
interface UserRolesResponse {
  roles?: string[];
  Roles?: string[];
}

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private static readonly SESSION_TTL_MS = 5 * 60_000;

  private http = inject(HttpClient);
  private apiEndpoint = inject(ApiEndpointService);
  private requestCache = inject(RequestCache);
  private scope = inject(SessionScope);
  private readonly reset$ = new Subject<void>();
  private sessionRevision = 0;
  private readonly pendingLogouts = signal(new Set<string>());
  private readonly logoutRequests = new Map<string, Observable<void>>();
  readonly offline = this.scope.offline;
  readonly logoutPending = computed(() => {
    const endpoint = this.endpoint();
    return this.pendingLogouts().has(endpoint) || this.readStorage(this.logoutKey(endpoint)) === '1';
  });

  private readonly authenticatedSignal = signal<boolean>(false);
  readonly isAuthenticated = this.authenticatedSignal.asReadonly();
  private lastVerifiedAt = 0;
  private inFlightSessionCheck$: Observable<boolean> | null = null;

  /**
   * Roles for the current session, populated from `/api/manage/roles`
   * after a successful auth check. Stays empty when the call fails or
   * returns nothing — admin-gated UI just hides in that case.
   */
  private readonly rolesSignal = signal<readonly string[]>([]);
  readonly roles = this.rolesSignal.asReadonly();
  readonly isAdmin = computed(() => hasAdminRole(this.rolesSignal()));
  readonly canEditCatalog = computed(() => canEditCatalog(this.rolesSignal()));

  getUserInfo(): Observable<User> {
    return this.http.get<UserInfoResponse>(this.apiEndpoint.url('manage/info'), {
      withCredentials: true,
    }).pipe(
      map((response) => response as unknown as User),
    );
  }

  private fetchRoles(): Observable<readonly string[]> {
    return this.http.get<UserRolesResponse>(this.apiEndpoint.url('manage/roles'), {
      withCredentials: true,
    }).pipe(
      timeout(AUTH_REQUEST_TIMEOUT_MS),
      map((response) => response?.roles ?? response?.Roles ?? []),
      catchError((error: unknown) => error instanceof HttpErrorResponse && error.status === 401
        ? throwError(() => error)
        : of<readonly string[]>([])),
    );
  }

  login(credentials: Credentials, keepSignedIn = false): Observable<LoginResult> {
    return defer(() => {
      if (this.logoutPending()) {
        return throwError(() => new Error('Finish signing out before signing in again.'));
      }

      this.clearSession();
      return this.http.post<IdentityLoginResponse | null>(
        `${this.apiEndpoint.url('login')}?useCookies=true&useSessionCookies=${!keepSignedIn}`,
        this.toLoginPayload(credentials), { withCredentials: true },
      ).pipe(
        timeout(AUTH_REQUEST_TIMEOUT_MS),
        map((response) => ({
          authenticated: response?.requiresTwoFactor !== true,
          requiresTwoFactor: response?.requiresTwoFactor === true,
        })),
        catchError((error: unknown) => this.isTwoFactorChallenge(error)
          ? of({ authenticated: false, requiresTwoFactor: true })
          : throwError(() => error)),
        takeUntil(this.reset$),
      );
    });
  }

  /**
   * POSTs to Identity's /api/register. Returns a normalized
   * {created, errors} result so the page doesn't have to know about
   * Identity's ValidationProblemDetails shape. We deliberately do NOT
   * auto-sign-in afterwards — if the admin-approval gate is enabled,
   * the user can't sign in yet, and even when it's off we want the
   * user to confirm their credentials work via the login screen.
   */
  register(email: string, password: string): Observable<RegisterResult> {
    return this.http.post(
      this.apiEndpoint.url('register'),
      { email, password },
      { withCredentials: true },
    ).pipe(
      map(() => ({ created: true, errors: [] as RegisterFieldError[] })),
      catchError((error: unknown) => {
        if (error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500) {
          return of({
            created: false,
            errors: this.parseRegisterErrors(error.error),
          });
        }
        return throwError(() => error);
      }),
    );
  }

  logout(): Observable<void> {
    return defer(() => {
      const endpoint = this.endpoint();
      const existing = this.logoutRequests.get(endpoint);
      if (existing) return existing;
      this.setLogoutPending(endpoint, true);
      void this.requestCache.clear().catch(() => undefined);
      this.clearSession();

      const logout$ = this.http.post<void>(this.apiEndpoint.url('logout'), {}, { withCredentials: true }).pipe(
        timeout(AUTH_REQUEST_TIMEOUT_MS),
        catchError((error: unknown) => error instanceof HttpErrorResponse && error.status === 401
          ? of(undefined)
          : throwError(() => error)),
        tap(() => this.setLogoutPending(endpoint, false)),
        finalize(() => this.logoutRequests.delete(endpoint)),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
      this.logoutRequests.set(endpoint, logout$);
      return logout$;
    });
  }

  isLoggedIn(forceRefresh = false): Observable<boolean> {
    if (this.logoutPending()) return of(false);
    const endpoint = this.endpoint();
    if (globalThis.navigator?.onLine === false) {
      return defer(() => from(this.restoreOffline(endpoint)));
    }
    if (!forceRefresh && !this.offline() && this.authenticatedSignal()
      && this.lastVerifiedAt > 0 && Date.now() - this.lastVerifiedAt < AuthService.SESSION_TTL_MS) {
      return of(true);
    }
    if (this.inFlightSessionCheck$) return this.inFlightSessionCheck$;

    const revision = this.sessionRevision;
    const check$ = this.getUserInfo().pipe(
      timeout(AUTH_REQUEST_TIMEOUT_MS),
      switchMap((user) => {
        if (revision !== this.sessionRevision) return of(false);
        const email = user.email?.trim().toLowerCase();
        if (!email) {
          this.resetSession();
          this.writeStorage(VERIFIED_ACCOUNT_KEY, null);
          return of(false);
        }
        return this.fetchRoles().pipe(
          switchMap((roles) => {
            if (revision !== this.sessionRevision) return of(false);
            const account = { endpoint, email, verifiedAt: Date.now() };
            return from(this.activate(account, roles, false));
          }),
        );
      }),
      catchError((error: unknown) => {
        if (revision !== this.sessionRevision) return of(false);
        if (error instanceof TimeoutError || (error instanceof HttpErrorResponse && error.status === 0)) {
          return from(this.restoreOffline(endpoint));
        }
        this.resetSession();
        this.writeStorage(VERIFIED_ACCOUNT_KEY, null);
        return of(false);
      }),
      takeUntil(this.reset$),
      defaultIfEmpty(false),
      finalize(() => {
        if (this.inFlightSessionCheck$ === check$) this.inFlightSessionCheck$ = null;
      }),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    this.inFlightSessionCheck$ = check$;
    return check$;
  }

  refreshSession(): Observable<boolean> {
    return this.isLoggedIn(true);
  }

  clearSession(): void {
    this.resetSession();
    this.writeStorage(VERIFIED_ACCOUNT_KEY, null);
    this.reset$.next();
  }

  /** Discard local state when another tab changes the account for this server. */
  handleStorageChange(event: StorageEvent): boolean {
    const endpoint = this.endpoint();
    if (event.key === this.logoutKey(endpoint)) {
      this.pendingLogouts.update((pending) => {
        const next = new Set(pending);
        if (event.newValue) next.add(endpoint);
        else next.delete(endpoint);
        return next;
      });
      if (!event.newValue) return false;
    } else if (event.key === VERIFIED_ACCOUNT_KEY) {
      try {
        const account = JSON.parse(event.newValue ?? 'null') as VerifiedAccount | null;
        if (account?.endpoint === endpoint
          && this.scope.owner() === JSON.stringify([account.endpoint, account.email])) return false;
      } catch {
        // The shared account marker is no longer usable.
      }
    } else if (event.key !== null) {
      return false;
    }

    const hadSession = this.scope.owner() !== null || this.inFlightSessionCheck$ !== null;
    this.resetSession();
    this.reset$.next();
    return hadSession;
  }

  private resetSession(): void {
    this.sessionRevision++;
    this.authenticatedSignal.set(false);
    this.rolesSignal.set([]);
    this.lastVerifiedAt = 0;
    this.inFlightSessionCheck$ = null;
    this.requestCache.openScope(null);
    this.scope.close();
  }

  private async activate(account: VerifiedAccount, roles: readonly string[], offline: boolean): Promise<boolean> {
    if (account.endpoint !== this.endpoint() || this.logoutPending()) return false;
    const owner = JSON.stringify([account.endpoint, account.email]);
    const revision = this.sessionRevision;
    this.requestCache.openScope(owner);
    this.scope.open(owner, offline);
    this.rolesSignal.set([...roles]);
    this.lastVerifiedAt = account.verifiedAt;
    if (!offline) this.writeStorage(VERIFIED_ACCOUNT_KEY, JSON.stringify(account));

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.requestCache.hydrate().catch(() => undefined),
        new Promise<void>((resolve) => { timer = setTimeout(resolve, 1500); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    if (revision !== this.sessionRevision || this.scope.owner() !== owner || this.logoutPending()) return false;
    this.authenticatedSignal.set(true);
    return true;
  }

  private restoreOffline(endpoint: string): Promise<boolean> {
    if (!this.logoutPending()) {
      try {
        const raw = this.readStorage(VERIFIED_ACCOUNT_KEY);
        const account = raw ? JSON.parse(raw) as Partial<VerifiedAccount> : null;
        const age = Date.now() - (account?.verifiedAt ?? 0);
        if (account?.endpoint === endpoint && typeof account.email === 'string' && account.email
          && typeof account.verifiedAt === 'number' && age >= 0 && age < OFFLINE_ACCESS_MS) {
          return this.activate({ endpoint, email: account.email, verifiedAt: account.verifiedAt }, [], true);
        }
      } catch {
        // No usable offline account on this device.
      }
    }
    this.resetSession();
    return Promise.resolve(false);
  }

  private endpoint(): string {
    const endpoint = this.apiEndpoint.endpoint();
    try {
      return new URL(endpoint, globalThis.location.origin).href;
    } catch {
      return endpoint;
    }
  }

  private logoutKey(endpoint: string): string {
    return `luminapath.logout-pending:${encodeURIComponent(endpoint)}`;
  }

  private setLogoutPending(endpoint: string, pending: boolean): void {
    const endpoints = new Set(this.pendingLogouts());
    if (pending) endpoints.add(endpoint);
    else endpoints.delete(endpoint);
    this.writeStorage(this.logoutKey(endpoint), pending ? '1' : null);
    this.pendingLogouts.set(endpoints);
  }

  private readStorage(key: string): string | null {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  private writeStorage(key: string, value: string | null): void {
    try {
      if (value === null) globalThis.localStorage?.removeItem(key);
      else globalThis.localStorage?.setItem(key, value);
    } catch {
      // Session controls still apply in memory when storage is unavailable.
    }
  }

  private toLoginPayload(credentials: Credentials) {
    return {
      email: credentials.email,
      password: credentials.password,
      twoFactorCode: credentials.twoFactorCode || undefined,
      twoFactorRecoveryCode: credentials.twoFactorRecoveryCode || undefined,
    };
  }

  /**
   * Extracts the backend's block reason from a failed-login error so
   * the login page can show a tailored message (e.g. "awaiting admin
   * approval") instead of the generic "invalid credentials".
   *
   * <p>Returns null when the header is missing, the value isn't a
   * recognized reason, or the input isn't an HttpErrorResponse — all
   * of which collapse to "show the generic message" upstream.</p>
   *
   * <p>The header is only readable cross-origin because the backend's
   * CORS policy adds it to `Access-Control-Expose-Headers` — see
   * <c>AddCors</c> in the .NET DependencyInjection.cs.</p>
   */
  getLoginBlockedReason(error: unknown): LoginBlockedReason | null {
    if (!(error instanceof HttpErrorResponse) || error.status !== 401) {
      return null;
    }
    const raw = error.headers?.get(LOGIN_BLOCKED_REASON_HEADER);
    if (!raw) {
      return null;
    }
    const trimmed = raw.trim();
    return (KNOWN_LOGIN_BLOCKED_REASONS as readonly string[]).includes(trimmed)
      ? (trimmed as LoginBlockedReason)
      : null;
  }

  /**
   * Flattens Identity's `{errors: {Email: ['msg'], Password: ['msg1','msg2']}}`
   * shape into the flat array our register page renders. Falls back to a
   * single generic error when the payload doesn't match the expected
   * shape (e.g. the backend returned a plain string).
   */
  private parseRegisterErrors(payload: unknown): RegisterFieldError[] {
    if (typeof payload === 'string' && payload.trim().length > 0) {
      return [{ field: '', message: payload }];
    }

    const problem = payload as IdentityValidationProblem | null;
    const errors = problem?.errors;
    if (!errors || typeof errors !== 'object') {
      return [{ field: '', message: 'Registration failed. Please try again.' }];
    }

    const flat: RegisterFieldError[] = [];
    for (const [field, messages] of Object.entries(errors)) {
      if (!Array.isArray(messages)) continue;
      for (const message of messages) {
        flat.push({ field, message: String(message) });
      }
    }
    return flat.length > 0
      ? flat
      : [{ field: '', message: 'Registration failed. Please try again.' }];
  }

  private isTwoFactorChallenge(error: unknown): boolean {
    if (!(error instanceof HttpErrorResponse) || error.status !== 401) {
      return false;
    }

    const payload = error.error;
    if (typeof payload === 'string') {
      return payload.includes('RequiresTwoFactor');
    }

    if (!payload || typeof payload !== 'object') {
      return false;
    }

    const problem = payload as { detail?: unknown; title?: unknown; errors?: unknown };
    return problem.detail === 'RequiresTwoFactor'
      || problem.title === 'RequiresTwoFactor'
      || JSON.stringify(problem.errors ?? '').includes('RequiresTwoFactor');
  }
}
