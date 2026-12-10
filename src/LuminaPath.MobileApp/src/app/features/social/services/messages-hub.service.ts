import { Injectable, OnDestroy, effect, inject, signal, untracked } from '@angular/core';
import { HubConnection, HubConnectionBuilder, HubConnectionState, LogLevel } from '@microsoft/signalr';
import { Observable, Subject } from 'rxjs';
import { AuthService } from 'src/app/core/auth/services/auth.service';
import { ApiEndpointService } from 'src/app/shared/services/api-endpoint.service';
import { DirectMessage } from '../models/friend.model';

@Injectable({ providedIn: 'root' })
export class MessagesHubService implements OnDestroy {
  private apiEndpoint = inject(ApiEndpointService);
  private auth = inject(AuthService, { optional: true });

  private connection: HubConnection | null = null;
  private startPromise: Promise<void> | null = null;
  private activeHubUrl: string | null = null;
  private wasAuthenticated = false;

  private readonly connectionStateSignal = signal<HubConnectionState>(HubConnectionState.Disconnected);
  private readonly received$ = new Subject<DirectMessage>();
  private readonly sent$ = new Subject<DirectMessage>();
  private readonly read$ = new Subject<{ byUserId: string }>();
  private readonly reconnected$ = new Subject<void>();

  readonly connectionState = this.connectionStateSignal.asReadonly();
  readonly messageReceived: Observable<DirectMessage> = this.received$.asObservable();
  readonly messageSent: Observable<DirectMessage> = this.sent$.asObservable();
  readonly messagesRead: Observable<{ byUserId: string }> = this.read$.asObservable();
  readonly reconnected: Observable<void> = this.reconnected$.asObservable();

  constructor() {
    if (this.auth) {
      effect(() => {
        const authenticated = this.auth!.isAuthenticated();
        untracked(() => {
          if (this.wasAuthenticated && !authenticated) {
            void this.stop();
          }
          this.wasAuthenticated = authenticated;
        });
      });
    }

    effect(() => {
      const nextUrl = this.hubUrl();
      untracked(() => {
        if (this.connection && this.activeHubUrl && this.activeHubUrl !== nextUrl) {
          void this.stop();
        }
      });
    });
  }

  async ensureStarted(): Promise<void> {
    const targetUrl = this.hubUrl();
    if (
      this.connection &&
      this.activeHubUrl === targetUrl &&
      this.connection.state === HubConnectionState.Connected
    ) {
      return;
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    if (this.connection) {
      const stale = this.connection;
      this.connection = null;
      this.activeHubUrl = null;
      await stale.stop().catch(() => undefined);
    }

    const connection = this.createConnection(targetUrl);
    this.connection = connection;
    this.activeHubUrl = targetUrl;

    connection.on('MessageReceived', (message: DirectMessage) => this.received$.next(message));
    connection.on('MessageSent', (message: DirectMessage) => this.sent$.next(message));
    connection.on('MessagesRead', (payload: { byUserId: string }) => this.read$.next(payload));

    connection.onreconnecting(() => {
      if (this.connection === connection) {
        this.connectionStateSignal.set(HubConnectionState.Reconnecting);
      }
    });
    connection.onreconnected(() => {
      if (this.connection === connection) {
        this.connectionStateSignal.set(HubConnectionState.Connected);
        this.reconnected$.next();
      }
    });
    connection.onclose(() => {
      if (this.connection === connection) {
        this.connection = null;
        this.activeHubUrl = null;
        this.connectionStateSignal.set(HubConnectionState.Disconnected);
      }
    });

    this.connectionStateSignal.set(HubConnectionState.Connecting);
    const pending = connection
      .start()
      .then(() => {
        if (this.connection === connection) {
          this.connectionStateSignal.set(HubConnectionState.Connected);
        }
      })
      .catch((error) => {
        if (this.connection === connection) {
          this.connection = null;
          this.activeHubUrl = null;
          this.connectionStateSignal.set(HubConnectionState.Disconnected);
        }
        throw error;
      })
      .finally(() => {
        if (this.startPromise === pending) {
          this.startPromise = null;
        }
      });

    this.startPromise = pending;
    return pending;
  }

  async send(recipientId: string, content: string): Promise<DirectMessage | null> {
    await this.ensureStarted();
    return (await this.connection!.invoke<DirectMessage | null>('Send', recipientId, content)) ?? null;
  }

  async markRead(otherUserId: string): Promise<void> {
    await this.ensureStarted();
    await this.connection!.invoke('MarkRead', otherUserId);
  }

  async stop(): Promise<void> {
    const existing = this.connection;
    this.connection = null;
    this.activeHubUrl = null;
    this.startPromise = null;
    this.connectionStateSignal.set(HubConnectionState.Disconnected);

    if (existing) {
      await existing.stop().catch(() => undefined);
    }
  }

  ngOnDestroy(): void {
    void this.stop();
  }

  protected createConnection(url: string): HubConnection {
    return new HubConnectionBuilder()
      .withUrl(url, { withCredentials: true })
      .withAutomaticReconnect()
      .configureLogging(LogLevel.Warning)
      .build();
  }

  private hubUrl(): string {
    const apiBase = this.apiEndpoint.endpoint().replace(/\/api\/?$/, '');
    return `${apiBase}/hubs/messages`;
  }
}
