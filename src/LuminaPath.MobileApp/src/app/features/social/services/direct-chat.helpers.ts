import { firstValueFrom } from 'rxjs';
import { DirectMessage } from '../models/friend.model';
import { DirectMessagesService } from '../services/direct-messages.service';
import { MessagesHubService } from '../services/messages-hub.service';

/**
 * Determines whether a SignalR message belongs to the active 1:1 conversation
 * between `currentUserId` (if known yet) and `otherUserId`.
 */
export function involvesConversation(
  message: DirectMessage,
  otherUserId: string,
  currentUserId: string,
): boolean {
  if (!otherUserId) {
    return false;
  }

  return (
    (message.senderId === otherUserId && message.recipientId === currentUserId)
    || (message.senderId === currentUserId && message.recipientId === otherUserId)
    || (!currentUserId && (message.senderId === otherUserId || message.recipientId === otherUserId))
  );
}

/**
 * Infers the signed-in user's ID from a conversation history or single incoming
 * message given the counterparty's user ID.
 */
export function deriveCurrentUserId(
  history: readonly DirectMessage[],
  otherUserId: string,
): string | null {
  if (!otherUserId) {
    return null;
  }

  for (const message of history) {
    if (message.senderId !== otherUserId) {
      return message.senderId;
    }
    if (message.recipientId !== otherUserId) {
      return message.recipientId;
    }
  }
  return null;
}

/**
 * Immutably appends `message` if its `id` is not already in `messages`.
 * Returns `null` when the message was already present.
 */
export function appendMessageIfNew(
  messages: readonly DirectMessage[],
  message: DirectMessage,
): DirectMessage[] | null {
  if (messages.some((existing) => existing.id === message.id)) {
    return null;
  }
  return [...messages, message];
}

/**
 * Sends a DM over SignalR when available, falling back to the REST endpoint
 * if the realtime hub is disconnected or rejects the invoke.
 */
export async function sendDirectMessageWithFallback(
  hub: MessagesHubService,
  messagesService: DirectMessagesService,
  recipientId: string,
  content: string,
): Promise<{ viaHub: boolean; message: DirectMessage | null }> {
  const sent = await hub.send(recipientId, content).catch(() => null);
  if (sent) {
    return { viaHub: true, message: sent };
  }
  const fallback = await firstValueFrom(messagesService.send(recipientId, content));
  return { viaHub: false, message: fallback };
}
