import { of } from 'rxjs';
import { DirectMessage } from '../models/friend.model';
import { DirectMessagesService } from './direct-messages.service';
import { MessagesHubService } from './messages-hub.service';
import {
  appendMessageIfNew,
  deriveCurrentUserId,
  involvesConversation,
  sendDirectMessageWithFallback,
} from './direct-chat.helpers';

function makeMessage(overrides: Partial<DirectMessage> = {}): DirectMessage {
  return {
    id: 1,
    senderId: 'alice',
    recipientId: 'bob',
    content: 'hi',
    sentAt: '2026-05-01T10:00:00Z',
    readAt: null,
    ...overrides,
  };
}

describe('direct-chat.helpers', () => {
  it('matches messages belonging to the active conversation', () => {
    const msg = makeMessage({ senderId: 'bob', recipientId: 'alice' });
    expect(involvesConversation(msg, 'bob', 'alice')).toBeTrue();
    expect(involvesConversation(msg, 'bob', '')).toBeTrue();
    expect(involvesConversation(msg, 'charlie', 'alice')).toBeFalse();
  });

  it('derives the current user ID from history', () => {
    const history = [makeMessage({ senderId: 'bob', recipientId: 'alice' })];
    expect(deriveCurrentUserId(history, 'bob')).toBe('alice');
    expect(deriveCurrentUserId([], 'bob')).toBeNull();
  });

  it('deduplicates messages by ID', () => {
    const existing = [makeMessage({ id: 42 })];
    expect(appendMessageIfNew(existing, makeMessage({ id: 42 }))).toBeNull();
    const updated = appendMessageIfNew(existing, makeMessage({ id: 43 }));
    expect(updated?.map((m) => m.id)).toEqual([42, 43]);
  });

  it('falls back to REST when SignalR hub send fails', async () => {
    const hub = jasmine.createSpyObj<MessagesHubService>('MessagesHubService', ['send']);
    const rest = jasmine.createSpyObj<DirectMessagesService>('DirectMessagesService', ['send']);
    const restMsg = makeMessage({ id: 99, content: 'fallback' });

    hub.send.and.returnValue(Promise.reject(new Error('offline')));
    rest.send.and.returnValue(of(restMsg));

    const result = await sendDirectMessageWithFallback(hub, rest, 'bob', 'fallback');
    expect(result.viaHub).toBeFalse();
    expect(result.message).toEqual(restMsg);
    expect(rest.send).toHaveBeenCalledWith('bob', 'fallback');
  });
});
