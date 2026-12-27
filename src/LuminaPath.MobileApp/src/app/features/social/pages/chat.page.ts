import { DatePipe } from '@angular/common';
import { AfterViewChecked, ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonIcon,
  IonInput,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular/standalone';
import { Subscription, firstValueFrom } from 'rxjs';
import { DirectMessage, FriendUser } from '../models/friend.model';
import { DirectMessagesService } from '../services/direct-messages.service';
import {
  appendMessageIfNew,
  deriveCurrentUserId,
  involvesConversation,
  sendDirectMessageWithFallback,
} from '../services/direct-chat.helpers';
import { FriendsService } from '../services/friends.service';
import { MessagesHubService } from '../services/messages-hub.service';

@Component({
  selector: 'app-chat',
  templateUrl: './chat.page.html',
  styleUrls: ['./chat.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    FormsModule,
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonFooter,
    IonHeader,
    IonIcon,
    IonInput,
    IonSpinner,
    IonTitle,
    IonToolbar,
  ],
})
export class ChatPage implements OnInit, OnDestroy, AfterViewChecked {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private friendsService = inject(FriendsService);
  private messagesService = inject(DirectMessagesService);
  private hub = inject(MessagesHubService);
  private readonly cdr = inject(ChangeDetectorRef);

  @ViewChild(IonContent) private contentRef?: IonContent;

  otherUserId = '';
  otherUser: FriendUser | null = null;
  currentUserId = '';
  messages: DirectMessage[] = [];
  draft = '';
  isLoading = true;
  errorMessage = '';
  sendError = '';
  isSending = false;

  private shouldScroll = false;
  private destroyed = false;
  private subscriptions: Subscription[] = [];

  async ngOnInit(): Promise<void> {
    this.otherUserId = this.route.snapshot.paramMap.get('userId') ?? '';
    if (!this.otherUserId) {
      this.router.navigate(['/friends']);
      return;
    }

    try {
      const friends = await firstValueFrom(this.friendsService.list());
      const match = friends.find((f) => f.user.id === this.otherUserId && f.status === 'Accepted');
      if (!match) {
        this.errorMessage = 'You are not friends with this user.';
        this.isLoading = false;
        return;
      }
      this.otherUser = match.user;

      const history = await firstValueFrom(this.messagesService.conversation(this.otherUserId, { take: 100 }));
      this.messages = history;
      this.currentUserId = deriveCurrentUserId(history, this.otherUserId) ?? '';
      this.shouldScroll = true;
    } catch {
      this.errorMessage = 'Could not load conversation.';
    } finally {
      this.isLoading = false;
      this.cdr.markForCheck();
    }

    try {
      await this.hub.ensureStarted();
      if (this.destroyed) {
        return;
      }
      this.subscriptions.push(
        this.hub.messageReceived.subscribe((message) => this.onIncoming(message)),
        this.hub.messageSent.subscribe((message) => this.onIncoming(message)),
      );
      await this.hub.markRead(this.otherUserId);
    } catch {
      // hub is best-effort; REST send still works.
    }
  }

  async send(): Promise<void> {
    const content = this.draft.trim();
    if (!content || this.isSending || this.isLoading || this.errorMessage) return;
    this.sendError = '';
    this.isSending = true;
    try {
      const result = await sendDirectMessageWithFallback(this.hub, this.messagesService, this.otherUserId, content);
      if (this.destroyed) return;
      if (result.message) this.onIncoming(result.message);
      if (this.draft.trim() === content) this.draft = '';
    } catch {
      this.sendError = 'Message not sent. Try sending again.';
    } finally {
      this.isSending = false;
      this.cdr.markForCheck();
    }
  }

  isMine(message: DirectMessage): boolean {
    return !!this.currentUserId && message.senderId === this.currentUserId;
  }

  ngAfterViewChecked(): void {
    if (this.shouldScroll) {
      this.shouldScroll = false;
      void this.contentRef?.scrollToBottom(0);
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.subscriptions.forEach((sub) => sub.unsubscribe());
    this.subscriptions = [];
  }

  private onIncoming(message: DirectMessage): void {
    if (!involvesConversation(message, this.otherUserId, this.currentUserId)) return;
    if (!this.currentUserId) {
      this.currentUserId = message.senderId === this.otherUserId ? message.recipientId : message.senderId;
    }
    this.appendIfNew(message);
    this.cdr.markForCheck();
    if (message.senderId === this.otherUserId) {
      void this.hub.markRead(this.otherUserId).catch(() => undefined);
    }
  }

  private appendIfNew(message: DirectMessage): void {
    const next = appendMessageIfNew(this.messages, message);
    if (!next) return;
    this.messages = next;
    this.shouldScroll = true;
  }
}
