'use client';

import { useCallback, useEffect, useState } from 'react';
import { Chat, useChat } from '@ai-sdk/react';
import { createChatTransport } from '@/lib/chat-transport';
import type { GroundlyUIMessage } from '@/components/workspace/chat-message-view';

interface ChatSessionCallbacks {
  onConversationCreated: (
    conversationId: string,
    isActiveSession: boolean
  ) => void;
  onSessionFinish: (params: {
    conversationId: string | null;
    isActiveSession: boolean;
    isError: boolean;
  }) => void;
  onSessionError: (params: {
    error: Error;
    conversationId: string | null;
    isActiveSession: boolean;
  }) => void;
}

interface ChatSessionManager {
  readonly initialChat: Chat<GroundlyUIMessage>;
  setHandlers: (
    callbacks: ChatSessionCallbacks,
    onStreamingChange: (ids: ReadonlySet<string>) => void
  ) => void;
  openOrReuseSession: (convId: string) => {
    session: Chat<GroundlyUIMessage>;
    isLiveInMemory: boolean;
  };
  startDraftSession: () => Chat<GroundlyUIMessage>;
  stopAndRemoveSession: (convId: string) => void;
}

const MAX_CACHED_IDLE_SESSIONS = 20;

function isChatBusy(session: Chat<GroundlyUIMessage>): boolean {
  return session.status === 'submitted' || session.status === 'streaming';
}

function createChatSessionManager(): ChatSessionManager {
  const transport = createChatTransport();
  let draftCounter = 1;
  const sessionsByConvId = new Map<string, Chat<GroundlyUIMessage>>();
  const convIdBySession = new Map<Chat<GroundlyUIMessage>, string | null>();
  const unsubBySession = new Map<Chat<GroundlyUIMessage>, () => void>();
  let activeChat: Chat<GroundlyUIMessage> | null = null;
  let callbacks: ChatSessionCallbacks | null = null;
  let onStreamingChange: ((ids: ReadonlySet<string>) => void) | null = null;

  function syncStreaming(): void {
    if (!onStreamingChange) return;
    const next = new Set<string>();
    for (const [convId, session] of sessionsByConvId.entries()) {
      if (isChatBusy(session)) {
        next.add(convId);
      }
    }
    onStreamingChange(next);
  }

  function disposeSession(session: Chat<GroundlyUIMessage>): void {
    const convId = convIdBySession.get(session);
    if (convId && sessionsByConvId.get(convId) === session) {
      sessionsByConvId.delete(convId);
    }
    convIdBySession.delete(session);
    const unsub = unsubBySession.get(session);
    if (unsub) {
      unsub();
      unsubBySession.delete(session);
    }
  }

  function evictExcessIdleSessions(): void {
    const idleSessions: Chat<GroundlyUIMessage>[] = [];
    for (const session of sessionsByConvId.values()) {
      if (session !== activeChat && !isChatBusy(session)) {
        idleSessions.push(session);
      }
    }
    const excess = idleSessions.length - MAX_CACHED_IDLE_SESSIONS;
    for (let i = 0; i < excess; i += 1) {
      const oldest = idleSessions[i];
      if (oldest) {
        disposeSession(oldest);
      }
    }
  }

  function cleanupIfIdleBackground(session: Chat<GroundlyUIMessage>): void {
    if (session === activeChat || isChatBusy(session)) {
      return;
    }
    const convId = convIdBySession.get(session);
    // Empty/unsaved draft sessions can be discarded immediately; persisted
    // conversations stay warm in LRU memory for instant 0ms switching.
    if (!convId || session.messages.length === 0) {
      disposeSession(session);
      return;
    }
    // Promote to most-recently-used in the Map insertion order.
    sessionsByConvId.delete(convId);
    sessionsByConvId.set(convId, session);
    evictExcessIdleSessions();
  }

  function buildSession(
    sessionId: string,
    initialConvId: string | null
  ): Chat<GroundlyUIMessage> {
    const session: Chat<GroundlyUIMessage> = new Chat<GroundlyUIMessage>({
      id: sessionId,
      transport,
      onData: (dataPart) => {
        if (dataPart.type === 'data-conversation') {
          const convId = dataPart.data.id;
          convIdBySession.set(session, convId);
          sessionsByConvId.set(convId, session);
          syncStreaming();
          callbacks?.onConversationCreated(convId, session === activeChat);
        }
      },
      onFinish: ({ isError }) => {
        const convId = convIdBySession.get(session) ?? null;
        syncStreaming();
        callbacks?.onSessionFinish({
          conversationId: convId,
          isActiveSession: session === activeChat,
          isError,
        });
        cleanupIfIdleBackground(session);
      },
      onError: (error) => {
        const convId = convIdBySession.get(session) ?? null;
        syncStreaming();
        callbacks?.onSessionError({
          error,
          conversationId: convId,
          isActiveSession: session === activeChat,
        });
        cleanupIfIdleBackground(session);
      },
    });

    convIdBySession.set(session, initialConvId);
    if (initialConvId) {
      sessionsByConvId.set(initialConvId, session);
    }
    const unsubStatus = session['~registerStatusCallback'](() => {
      syncStreaming();
    });
    unsubBySession.set(session, unsubStatus);
    return session;
  }

  function setActive(next: Chat<GroundlyUIMessage>): void {
    const prev = activeChat;
    activeChat = next;
    if (prev && prev !== next) {
      cleanupIfIdleBackground(prev);
    }
    syncStreaming();
  }

  const initialChat = buildSession('draft-1', null);
  activeChat = initialChat;

  return {
    initialChat,
    setHandlers(nextCallbacks, nextOnStreamingChange) {
      callbacks = nextCallbacks;
      onStreamingChange = nextOnStreamingChange;
    },
    openOrReuseSession(convId) {
      const existing = sessionsByConvId.get(convId);
      if (existing && (isChatBusy(existing) || existing.messages.length > 0)) {
        // Promote to most-recently-used.
        sessionsByConvId.delete(convId);
        sessionsByConvId.set(convId, existing);
        setActive(existing);
        return { session: existing, isLiveInMemory: true };
      }
      const fresh = buildSession(convId, convId);
      setActive(fresh);
      return { session: fresh, isLiveInMemory: false };
    },
    startDraftSession() {
      draftCounter += 1;
      const draft = buildSession(`draft-${draftCounter}`, null);
      setActive(draft);
      return draft;
    },
    stopAndRemoveSession(convId) {
      const existing = sessionsByConvId.get(convId);
      if (!existing) return;
      if (isChatBusy(existing)) {
        void existing.stop();
      }
      sessionsByConvId.delete(convId);
      convIdBySession.delete(existing);
      const unsub = unsubBySession.get(existing);
      if (unsub) {
        unsub();
        unsubBySession.delete(existing);
      }
      syncStreaming();
    },
  };
}

/**
 * Manages per-conversation Vercel AI SDK `Chat` instances so users can switch
 * chats or start a new chat while an earlier answer finishes streaming in the
 * background.
 */
export function useChatSessions({
  onConversationCreated,
  onSessionFinish,
  onSessionError,
}: ChatSessionCallbacks) {
  const [manager] = useState<ChatSessionManager>(createChatSessionManager);
  const [activeChat, setActiveChat] = useState<Chat<GroundlyUIMessage>>(
    manager.initialChat
  );
  const [streamingConversationIds, setStreamingConversationIds] = useState<
    ReadonlySet<string>
  >(() => new Set());

  const handleStreamingChange = useCallback((next: ReadonlySet<string>) => {
    setStreamingConversationIds((prev) => {
      if (prev.size === next.size) {
        let same = true;
        for (const id of next) {
          if (!prev.has(id)) {
            same = false;
            break;
          }
        }
        if (same) return prev;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    manager.setHandlers(
      { onConversationCreated, onSessionFinish, onSessionError },
      handleStreamingChange
    );
  }, [
    manager,
    onConversationCreated,
    onSessionFinish,
    onSessionError,
    handleStreamingChange,
  ]);

  const openOrReuseSession = useCallback(
    (convId: string) => {
      const result = manager.openOrReuseSession(convId);
      setActiveChat(result.session);
      return result;
    },
    [manager]
  );

  const startDraftSession = useCallback(() => {
    const draft = manager.startDraftSession();
    setActiveChat(draft);
    return draft;
  }, [manager]);

  const stopAndRemoveSession = useCallback(
    (convId: string) => {
      manager.stopAndRemoveSession(convId);
    },
    [manager]
  );

  const chat = useChat<GroundlyUIMessage>({
    chat: activeChat,
  });

  return {
    chat,
    activeChat,
    streamingConversationIds,
    openOrReuseSession,
    startDraftSession,
    stopAndRemoveSession,
  };
}
