import { DatePipe } from '@angular/common';
import { AfterViewChecked, ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import {
  IonBadge,
  IonButton,
  IonContent,
  IonIcon,
  IonInput,
  IonRefresher,
  IonRefresherContent,
  IonSearchbar,
  IonSegment,
  IonSegmentButton,
  IonSpinner,
} from '@ionic/angular/standalone';
import { Subject, Subscription, catchError, firstValueFrom, of, switchMap, timer } from 'rxjs';
import {
  DirectMessage,
  FriendActivityItem,
  FriendLibraryItem,
  FriendProfile,
  FriendUser,
  Friendship,
} from '../models/friend.model';
import { DirectMessagesService } from '../services/direct-messages.service';
import {
  appendMessageIfNew,
  deriveCurrentUserId,
  involvesConversation,
  sendDirectMessageWithFallback,
} from '../services/direct-chat.helpers';
import { FriendsService } from '../services/friends.service';
import { MessagesHubService } from '../services/messages-hub.service';

type Tab = 'friends' | 'pending' | 'find';

@Component({
  selector: 'app-friends',
  templateUrl: './friends.page.html',
  styleUrls: ['./friends.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    FormsModule,
    IonBadge,
    IonButton,
    IonContent,
    IonIcon,
    IonInput,
    IonRefresher,
    IonRefresherContent,
    IonSearchbar,
    IonSegment,
    IonSegmentButton,
    IonSpinner,
  ],
})
export class FriendsPage implements OnInit, OnDestroy, AfterViewChecked {
  private readonly router = inject(Router);
  private friendsService = inject(FriendsService);
  private messagesService = inject(DirectMessagesService);
  private hub = inject(MessagesHubService);
  private readonly cdr = inject(ChangeDetectorRef);

  @ViewChild('chatMessages') private chatMessagesRef?: ElementRef<HTMLDivElement>;

  tab: Tab = 'friends';
  isLoading = false;
  errorMessage = '';

  friends: Friendship[] = [];
  pending: Friendship[] = [];

  searchQuery = '';
  searchResults: FriendUser[] = [];
  isSearching = false;

  activeChat: Friendship | null = null;
  activeProfileFriend: Friendship | null = null;
  selectedProfile: FriendProfile | null = null;
  isProfileLoading = false;
  profileErrorMessage = '';
  currentUserId = '';
  messages: DirectMessage[] = [];
  draft = '';
  isChatLoading = false;
  chatErrorMessage = '';
  isSending = false;
  chatPosition = { x: 24, y: 96 };

  private readonly searchInput$ = new Subject<string>();
  private readonly subscriptions: Subscription[] = [];
  private chatSubscriptions: Subscription[] = [];
  private chatRequestSeq = 0;
  private profileRequestSeq = 0;
  searchError = '';
  sendError = '';
  private destroyed = false;
  private dragStart: { pointerId: number; x: number; y: number; left: number; top: number } | null = null;
  private shouldScrollChat = false;

  constructor() {
    this.subscriptions.push(
      this.searchInput$
        .pipe(
          switchMap((query) => {
            const trimmed = query.trim();
            this.searchResults = [];
            this.searchError = '';
            this.isSearching = !!trimmed;
            this.cdr.markForCheck();
            if (!trimmed) {
              return of<FriendUser[]>([]);
            }
            return timer(300).pipe(
              switchMap(() => this.friendsService.search(trimmed)),
              catchError(() => {
                this.searchError = 'Search failed. Please try again.';
                return of<FriendUser[]>([]);
              }),
            );
          }),
        )
        .subscribe((results) => {
          this.searchResults = this.filterOutExisting(results);
          this.isSearching = false;
          this.cdr.markForCheck();
        }),
    );
  }

  async ngOnInit(): Promise<void> {
    await this.refresh();
  }

  async refresh(event?: CustomEvent): Promise<void> {
    this.isLoading = !event;
    this.errorMessage = '';
    try {
      const all = await firstValueFrom(this.friendsService.list());
      this.friends = all.filter((f) => f.status === 'Accepted');
      this.pending = all.filter((f) => f.status === 'Pending');
    } catch {
      this.errorMessage = 'Could not load friends.';
    } finally {
      this.isLoading = false;
      (event?.target as HTMLIonRefresherElement | undefined)?.complete?.();
      this.cdr.markForCheck();
    }
  }

  setTab(value: string | number | undefined): void {
    if (value === 'friends' || value === 'pending' || value === 'find') {
      this.tab = value;
    }
  }

  onSearchChange(value: string | null | undefined): void {
    const text = value ?? '';
    this.searchQuery = text;
    this.searchInput$.next(text);
  }

  async sendRequest(user: FriendUser): Promise<void> {
    try {
      await firstValueFrom(this.friendsService.sendRequest(user.id));
      this.searchResults = this.searchResults.filter((u) => u.id !== user.id);
      await this.refresh();
    } catch {
      this.errorMessage = 'Could not send request.';
    } finally {
      this.cdr.markForCheck();
    }
  }

  async accept(friendship: Friendship): Promise<void> {
    try {
      this.errorMessage = '';
      await firstValueFrom(this.friendsService.accept(friendship.id));
      await this.refresh();
    } catch {
      this.errorMessage = 'Could not accept friend request.';
    } finally {
      this.cdr.markForCheck();
    }
  }

  async decline(friendship: Friendship): Promise<void> {
    try {
      this.errorMessage = '';
      await firstValueFrom(this.friendsService.decline(friendship.id));
      await this.refresh();
    } catch {
      this.errorMessage = 'Could not decline friend request.';
    } finally {
      this.cdr.markForCheck();
    }
  }

  async removeFriend(friendship: Friendship): Promise<void> {
    try {
      this.errorMessage = '';
      await firstValueFrom(this.friendsService.remove(friendship.id));
      if (this.activeChat?.id === friendship.id) {
        this.closeChat();
      }
      if (this.activeProfileFriend?.id === friendship.id) {
        this.closeProfile();
      }
      await this.refresh();
    } catch {
      this.errorMessage = 'Could not remove friend.';
    } finally {
      this.cdr.markForCheck();
    }
  }

  async openProfile(friendship: Friendship): Promise<void> {
    if (this.activeProfileFriend?.id === friendship.id && this.selectedProfile) {
      return;
    }

    const seq = ++this.profileRequestSeq;
    this.activeProfileFriend = friendship;
    this.selectedProfile = null;
    this.profileErrorMessage = '';
    this.isProfileLoading = true;

    try {
      const profile = await firstValueFrom(this.friendsService.profile(friendship.user.id));
      if (seq === this.profileRequestSeq) this.selectedProfile = profile;
    } catch {
      if (seq === this.profileRequestSeq) this.profileErrorMessage = 'Could not load profile.';
    } finally {
      if (seq === this.profileRequestSeq) this.isProfileLoading = false;
      this.cdr.markForCheck();
    }
  }

  closeProfile(): void {
    ++this.profileRequestSeq;
    this.activeProfileFriend = null;
    this.selectedProfile = null;
    this.profileErrorMessage = '';
    this.isProfileLoading = false;
  }

  async openChat(friendship: Friendship): Promise<void> {
    if (window.matchMedia('(max-width: 640px)').matches) {
      await this.router.navigate(['/chat', friendship.user.id]);
      return;
    }
    const seq = ++this.chatRequestSeq;
    this.sendError = '';
    this.isSending = false;
    this.clearChatSubscriptions();
    this.activeChat = friendship;
    this.messages = [];
    this.draft = '';
    this.currentUserId = '';
    this.chatErrorMessage = '';
    this.isChatLoading = true;
    this.placeChatPanel();

    try {
      const history = await firstValueFrom(this.messagesService.conversation(friendship.user.id, { take: 100 }));
      if (this.destroyed || seq !== this.chatRequestSeq) {
        return;
      }
      this.messages = history;
      this.currentUserId = deriveCurrentUserId(history, friendship.user.id) ?? '';
      this.shouldScrollChat = true;
    } catch {
      if (this.destroyed || seq !== this.chatRequestSeq) {
        return;
      }
      this.chatErrorMessage = 'Could not load conversation.';
    } finally {
      if (!this.destroyed && seq === this.chatRequestSeq) {
        this.isChatLoading = false;
      }
      this.cdr.markForCheck();
    }

    try {
      await this.hub.ensureStarted();
      if (this.destroyed || seq !== this.chatRequestSeq) {
        return;
      }
      this.clearChatSubscriptions();
      this.chatSubscriptions = [
        this.hub.messageReceived.subscribe((message) => this.onIncoming(message)),
        this.hub.messageSent.subscribe((message) => this.onIncoming(message)),
      ];
      await this.hub.markRead(friendship.user.id);
    } catch {
      // Realtime chat is best-effort; REST sending still works.
    }
  }

  closeChat(): void {
    ++this.chatRequestSeq;
    this.clearChatSubscriptions();
    this.activeChat = null;
    this.messages = [];
    this.draft = '';
    this.chatErrorMessage = '';
  }

  async send(): Promise<void> {
    const seq = this.chatRequestSeq;
    const userId = this.activeChat?.user.id;
    const content = this.draft.trim();
    if (!userId || !content || this.isSending || this.isChatLoading || this.chatErrorMessage) {
      return;
    }

    this.isSending = true;
    this.sendError = '';
    try {
      const result = await sendDirectMessageWithFallback(this.hub, this.messagesService, userId, content);
      if (seq !== this.chatRequestSeq) return;
      if (result.message) this.onIncoming(result.message);
      if (this.draft.trim() === content) this.draft = '';
    } catch {
      if (seq === this.chatRequestSeq) this.sendError = 'Message not sent. Try sending again.';
    } finally {
      if (seq === this.chatRequestSeq) this.isSending = false;
      this.cdr.markForCheck();
    }
  }

  startChatDrag(event: PointerEvent): void {
    if (!this.activeChat) {
      return;
    }

    const element = event.target as HTMLElement | null;
    if (element?.closest('ion-button, button, a, input, textarea')) {
      return;
    }

    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    this.dragStart = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: this.chatPosition.x,
      top: this.chatPosition.y,
    };
  }

  moveChatDrag(event: PointerEvent): void {
    if (!this.dragStart || this.dragStart.pointerId !== event.pointerId) {
      return;
    }

    const maxX = Math.max(12, window.innerWidth - 420);
    const maxY = Math.max(12, window.innerHeight - 560);
    this.chatPosition = {
      x: this.clamp(this.dragStart.left + event.clientX - this.dragStart.x, 12, maxX),
      y: this.clamp(this.dragStart.top + event.clientY - this.dragStart.y, 12, maxY),
    };
  }

  endChatDrag(event: PointerEvent): void {
    if (this.dragStart?.pointerId === event.pointerId) {
      this.dragStart = null;
    }
  }

  isMine(message: DirectMessage): boolean {
    return !!this.currentUserId && message.senderId === this.currentUserId;
  }

  initial(name: string): string {
    return name?.trim()?.[0]?.toUpperCase() ?? '?';
  }

  displayName(user: FriendUser): string {
    return user.fullName || user.userName;
  }

  kindLabel(item: FriendLibraryItem): string {
    switch (item.kind) {
      case 'games':
        return 'Game';
      case 'animes':
        return 'Anime';
      case 'movies':
        return 'Movie';
      case 'series':
        return 'Series';
      default:
        return 'Library';
    }
  }

  itemMeta(item: FriendLibraryItem): string {
    const parts = [this.statusLabel(item.status)];
    if (item.rating !== null && item.rating !== undefined) {
      parts.push(`${item.rating}/10`);
    }
    if (item.timeSpend !== null && item.timeSpend !== undefined && item.timeSpend > 0) {
      parts.push(`${Number(item.timeSpend.toFixed(1))}h`);
    }
    return parts.join(' - ');
  }

  dateLabel(value: string | null): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('en', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(date);
  }

  trackByLibraryItem(_: number, item: FriendLibraryItem): string {
    return `${item.kind}:${item.libraryEntryId}`;
  }

  trackByActivity(_: number, item: FriendActivityItem): string {
    return `${item.kind}:${item.item.kind}:${item.item.libraryEntryId}:${item.verb}`;
  }

  ngAfterViewChecked(): void {
    if (this.shouldScrollChat) {
      this.shouldScrollChat = false;
      const element = this.chatMessagesRef?.nativeElement;
      if (element) {
        element.scrollTop = element.scrollHeight;
      }
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    ++this.profileRequestSeq;
    ++this.chatRequestSeq;
    this.subscriptions.forEach((sub) => sub.unsubscribe());
    this.clearChatSubscriptions();
  }

  private onIncoming(message: DirectMessage): void {
    const otherUserId = this.activeChat?.user.id;
    if (!otherUserId || !involvesConversation(message, otherUserId, this.currentUserId)) {
      return;
    }

    if (!this.currentUserId) {
      this.currentUserId = message.senderId === otherUserId ? message.recipientId : message.senderId;
    }

    this.appendIfNew(message);
    this.cdr.markForCheck();
    if (message.senderId === otherUserId) {
      void this.hub.markRead(otherUserId).catch(() => undefined);
    }
  }

  private appendIfNew(message: DirectMessage): void {
    const next = appendMessageIfNew(this.messages, message);
    if (!next) {
      return;
    }

    this.messages = next;
    this.shouldScrollChat = true;
  }

  private filterOutExisting(results: FriendUser[]): FriendUser[] {
    const known = new Set([
      ...this.friends.map((f) => f.user.id),
      ...this.pending.map((f) => f.user.id),
    ]);
    return results.filter((u) => !known.has(u.id));
  }

  private clearChatSubscriptions(): void {
    this.chatSubscriptions.forEach((sub) => sub.unsubscribe());
    this.chatSubscriptions = [];
  }

  private placeChatPanel(): void {
    const isSmall = window.innerWidth < 700;
    this.chatPosition = isSmall
      ? { x: 12, y: 74 }
      : { x: Math.max(24, window.innerWidth - 456), y: 94 };
  }

  private clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
  }

  private statusLabel(status: string): string {
    return status
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/^./, (char) => char.toUpperCase());
  }
}
