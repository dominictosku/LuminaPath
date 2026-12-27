import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { DirectMessage, Friendship, FriendUser } from '../models/friend.model';
import { DirectMessagesService } from '../services/direct-messages.service';
import { FriendsService } from '../services/friends.service';
import { MessagesHubService } from '../services/messages-hub.service';
import { ChatPage } from './chat.page';
import { FriendsPage } from './friends.page';

describe('Conversations', () => {
  const friend = { id: 1, user: { id: 'friend' } } as Friendship;
  const message = { id: 1, senderId: 'me', recipientId: 'friend', content: 'Hi' } as DirectMessage;
  const send = vi.fn();
  const search = vi.fn();

  beforeEach(() => {
    send.mockReset();
    search.mockReset();
    TestBed.configureTestingModule({ providers: [
      provideRouter([]),
      { provide: FriendsService, useValue: { search } },
      { provide: MessagesHubService, useValue: { send: async () => null } },
      { provide: DirectMessagesService, useValue: { send } },
    ] });
  });

  it('keeps the conversation and draft usable after a failed send', async () => {
    const page = TestBed.createComponent(ChatPage).componentInstance;
    page.otherUserId = friend.user.id;
    page.isLoading = false;
    page.draft = 'Hi';
    send.mockReturnValueOnce(throwError(() => new Error('offline'))).mockReturnValueOnce(of(message));
    await page.send();
    expect(page.sendError).toContain('Try');
    expect(page.errorMessage).toBe('');
    expect(page.draft).toBe('Hi');
    await page.send();
    expect(page.sendError).toBe('');
    expect(page.draft).toBe('');
    expect(page.messages).toEqual([message]);
    expect(page.isMine(message)).toBe(true);
  });

  it('does not append a delayed reply or erase the draft in another conversation', async () => {
    const page = TestBed.createComponent(FriendsPage).componentInstance;
    page.activeChat = friend;
    page.draft = 'Hi';
    send.mockReturnValueOnce(of(message));
    const pending = page.send();
    page.closeChat();
    page.activeChat = { id: 2, user: { id: 'other' } } as Friendship;
    page.draft = 'New draft';
    await pending;
    expect(page.messages).toEqual([]);
    expect(page.draft).toBe('New draft');
  });

  it('cancels a pending friend lookup when the search is cleared', () => {
    vi.useFakeTimers();
    try {
      const results = new Subject<FriendUser[]>();
      search.mockReturnValue(results);
      const page = TestBed.createComponent(FriendsPage).componentInstance;
      page.onSearchChange('someone');
      vi.advanceTimersByTime(301);
      expect(search).toHaveBeenCalledWith('someone');
      page.onSearchChange('');
      results.next([friend.user]);
      expect(page.searchResults).toEqual([]);
      expect(page.isSearching).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
