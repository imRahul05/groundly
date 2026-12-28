'use client';

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { CitationItem, DocumentItem } from '@groundly/shared';
import { Activity } from '@/components/ai-elements/activity';
import { getAskNextSuggestions } from '@/lib/ask-next';
import { AskNext } from './ask-next';
import { getCitedSources } from './answer-sources';
import { ChatMessageItem } from './chat-message-item';
import { ConversationLoadFailed, ConversationLoading } from './chat-states';
import {
  extractMessageView,
  findModelLabel,
  getAnswerModelId,
  type GroundlyUIMessage,
} from './chat-message-view';
import { NewChatScreen } from './new-chat-screen';

interface ChatThreadProps {
  messages: GroundlyUIMessage[];
  isStreaming: boolean;
  isRewindPending: boolean;
  isLoadingConversation: boolean;
  hasLoadFailed: boolean;
  onRetryLoad: () => void;
  onNewChat: () => void;
  /** Shown in the new chat greeting; may be empty. */
  userName: string;
  documents: DocumentItem[];
  readyDocuments: DocumentItem[];
  selectedDocumentIds: string[];
  onToggleDocument: (documentId: string) => void;
  onAsk: (question: string) => void;
  isFreeKeyReady: boolean;
  onSelectCitation: (citation: CitationItem) => void;
  onRegenerate: (assistantIndex: number) => void;
  onRestoreCheckpoint: (targetMessageId: string, uiMessageId: string) => void;
  endRef: RefObject<HTMLDivElement | null>;
}

function toggled(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}

/** Everything inside the scrolling chat: states, messages, the live card and "Ask next". */
export function ChatThread({
  messages,
  isStreaming,
  isRewindPending,
  isLoadingConversation,
  hasLoadFailed,
  onRetryLoad,
  onNewChat,
  userName,
  documents,
  readyDocuments,
  selectedDocumentIds,
  onToggleDocument,
  onAsk,
  isFreeKeyReady,
  onSelectCitation,
  onRegenerate,
  onRestoreCheckpoint,
  endRef,
}: ChatThreadProps) {
  const [expandedCitationIds, setExpandedCitationIds] = useState<string[]>([]);
  const [expandedUncitedIds, setExpandedUncitedIds] = useState<string[]>([]);

  // Stable callbacks, so a keystroke or a new word re-renders only what changed.
  const latest = useRef({ onSelectCitation, onRegenerate, onRestoreCheckpoint });
  useEffect(() => {
    latest.current = { onSelectCitation, onRegenerate, onRestoreCheckpoint };
  });
  const actions = useMemo(
    () => ({
      onToggleCitations: (id: string) =>
        setExpandedCitationIds((prev) => toggled(prev, id)),
      onToggleUncited: (id: string) =>
        setExpandedUncitedIds((prev) => toggled(prev, id)),
      onSelectCitation: (citation: CitationItem) =>
        latest.current.onSelectCitation(citation),
      onRegenerate: (index: number) => latest.current.onRegenerate(index),
      onRestoreCheckpoint: (targetId: string, uiMessageId: string) =>
        latest.current.onRestoreCheckpoint(targetId, uiMessageId),
    }),
    []
  );

  /** Label of the new model, by id of the first answer it gave. */
  const modelSwitches = useMemo(() => {
    const switches = new Map<string, string>();
    let previousId: string | null = null;
    for (const msg of messages) {
      const answerModelId: string | null =
        msg.role === 'assistant' ? getAnswerModelId(extractMessageView(msg)) : null;
      if (!answerModelId) continue;
      const label = findModelLabel(answerModelId);
      if (previousId && previousId !== answerModelId && label) {
        switches.set(msg.id, label);
      }
      previousId = answerModelId;
    }
    return switches;
  }, [messages]);

  const askNext = useMemo(() => {
    const last = messages.at(-1);
    if (!last || last.role !== 'assistant' || isStreaming) return [];
    const view = extractMessageView(last);
    if (view.text.trim().length === 0) return [];
    const citedDocumentIds = [
      ...new Set(getCitedSources(view).map((c) => c.documentId)),
    ];
    const asked = messages
      .filter((m) => m.role === 'user')
      .map((m) => extractMessageView(m).text);
    return getAskNextSuggestions(citedDocumentIds, documents, asked);
  }, [messages, documents, isStreaming]);

  if (isLoadingConversation) {
    return (
      <>
        <ConversationLoading />
        <div ref={endRef} />
      </>
    );
  }
  if (hasLoadFailed) {
    return <ConversationLoadFailed onRetry={onRetryLoad} onNewChat={onNewChat} />;
  }
  if (messages.length === 0) {
    return (
      <NewChatScreen
        userName={userName}
        documents={documents}
        readyDocuments={readyDocuments}
        selectedDocumentIds={selectedDocumentIds}
        onToggleDocument={onToggleDocument}
        onAsk={onAsk}
        isDisabled={isStreaming}
        isFreeKeyReady={isFreeKeyReady}
      />
    );
  }

  return (
    <>
      {messages.map((msg, index) => (
        <ChatMessageItem
          key={msg.id}
          msg={msg}
          index={index}
          switchedToModel={modelSwitches.get(msg.id) ?? null}
          messageCount={messages.length}
          isStreaming={isStreaming}
          isCitationsExpanded={expandedCitationIds.includes(msg.id)}
          isUncitedExpanded={expandedUncitedIds.includes(msg.id)}
          isRewindPending={isRewindPending}
          {...actions}
        />
      ))}
      {isStreaming && messages.at(-1)?.role === 'user' && (
        <Activity
          steps={[]}
          reasoning=""
          citations={[]}
          isLive
          hasAnswer={false}
          onSelectCitation={onSelectCitation}
        />
      )}
      <AskNext suggestions={askNext} onAsk={onAsk} isDisabled={isStreaming} />
      <div ref={endRef} />
    </>
  );
}
