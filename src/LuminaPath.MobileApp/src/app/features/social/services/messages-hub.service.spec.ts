import { Injectable, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HubConnection, HubConnectionState } from '@microsoft/signalr';
import { ApiEndpointService } from 'src/app/shared/services/api-endpoint.service';
import { MessagesHubService } from './messages-hub.service';

class FakeHubConnection {
  state: HubConnectionState = HubConnectionState.Disconnected;
  startCalls = 0;
  stopCalls = 0;
  shouldFailNextStart = false;
  private closeCallback?: (error?: Error) => void;
  private reconnectingCallback?: (error?: Error) => void;
  private reconnectedCallback?: (connectionId?: string) => void;
  private handlers = new Map<string, (...args: unknown[]) => void>();

  on(methodName: string, handler: (...args: unknown[]) => void): void {
    this.handlers.set(methodName, handler);
  }

  onclose(callback: (error?: Error) => void): void {
    this.closeCallback = callback;
  }

  onreconnecting(callback: (error?: Error) => void): void {
    this.reconnectingCallback = callback;
  }

  onreconnected(callback: (connectionId?: string) => void): void {
    this.reconnectedCallback = callback;
  }

  async start(): Promise<void> {
    this.startCalls++;
    if (this.shouldFailNextStart) {
      this.shouldFailNextStart = false;
      this.state = HubConnectionState.Disconnected;
      throw new Error('connect failed');
    }
    this.state = HubConnectionState.Connected;
  }

  async stop(): Promise<void> {
    this.stopCalls++;
    this.state = HubConnectionState.Disconnected;
  }

  async invoke<T>(): Promise<T> {
    return null as T;
  }

  triggerClose(): void {
    this.state = HubConnectionState.Disconnected;
    this.closeCallback?.();
  }

  triggerReconnecting(): void {
    this.state = HubConnectionState.Reconnecting;
    this.reconnectingCallback?.();
  }

  triggerReconnected(): void {
    this.state = HubConnectionState.Connected;
    this.reconnectedCallback?.('conn-2');
  }
}

@Injectable()
class TestableMessagesHubService extends MessagesHubService {
  readonly createdConnections: { url: string; connection: FakeHubConnection }[] = [];

  protected override createConnection(url: string): HubConnection {
    const fake = new FakeHubConnection();
    this.createdConnections.push({ url, connection: fake });
    return fake as unknown as HubConnection;
  }
}

describe('MessagesHubService', () => {
  let service: TestableMessagesHubService;
  const endpointSignal = signal('https://api.example.test/api');

  beforeEach(() => {
    endpointSignal.set('https://api.example.test/api');
    TestBed.configureTestingModule({
      providers: [
        TestableMessagesHubService,
        {
          provide: ApiEndpointService,
          useValue: { endpoint: endpointSignal.asReadonly() },
        },
      ],
    });
    service = TestBed.inject(TestableMessagesHubService);
  });

  it('restarts cleanly after onclose instead of returning a stale startPromise', async () => {
    await service.ensureStarted();
    expect(service.createdConnections.length).toBe(1);
    expect(service.connectionState()).toBe(HubConnectionState.Connected);

    service.createdConnections[0].connection.triggerClose();
    expect(service.connectionState()).toBe(HubConnectionState.Disconnected);

    await service.ensureStarted();
    expect(service.createdConnections.length).toBe(2);
    expect(service.createdConnections[1].connection.startCalls).toBe(1);
    expect(service.connectionState()).toBe(HubConnectionState.Connected);
  });

  it('tracks reconnecting and reconnected events', async () => {
    let reconnectedCount = 0;
    service.reconnected.subscribe(() => {
      reconnectedCount++;
    });

    await service.ensureStarted();
    const first = service.createdConnections[0].connection;
    first.triggerReconnecting();
    expect(service.connectionState()).toBe(HubConnectionState.Reconnecting);

    first.triggerReconnected();
    expect(service.connectionState()).toBe(HubConnectionState.Connected);
    expect(reconnectedCount).toBe(1);
  });

  it('rebuilds the connection when the API endpoint changes', async () => {
    await service.ensureStarted();
    expect(service.createdConnections[0].url).toBe('https://api.example.test/hubs/messages');

    endpointSignal.set('https://next.example.test/api');
    TestBed.flushEffects();

    await service.ensureStarted();
    expect(service.createdConnections.length).toBe(2);
    expect(service.createdConnections[0].connection.stopCalls).toBe(1);
    expect(service.createdConnections[1].url).toBe('https://next.example.test/hubs/messages');
  });
});
