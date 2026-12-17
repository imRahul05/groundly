'use client';

import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { useQueryClient } from '@tanstack/react-query';
import {
  FileText,
  HelpCircle,
  KeyRound,
  Loader2,
  LogOut,
  Menu,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  DEFAULT_CHAT_MODEL_ID,
  DEFAULT_REASONING_EFFORT,
  KEY_PROVIDERS,
  getModelById,
  resolveSupportedReasoningEffort,
  type AuthUser,
  type CitationItem,
  type DocumentItem,
  type DocumentVersionItem,
  type ModelId,
  type ReasoningEffort,
  type TokenUsageMetrics,
} from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useFollowStream } from '@/hooks/use-follow-stream';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { ThemeToggle } from '@/components/ui/theme-toggle';
import { SuggestionsBar } from '@/components/ai-elements/suggestions';
import { PromptInput } from '@/components/ai-elements/prompt-input';
import { KeyVaultDialog } from '@/components/vault/key-vault-dialog';
import { DocumentSidebar } from '@/components/documents/document-sidebar';
import { DocumentViewer } from '@/components/documents/document-viewer';
import { ChatToolbar } from '@/components/workspace/chat-toolbar';
import {
  createViewerFooter,
  ViewerPanel,
} from '@/components/workspace/viewer-panel';
import {
  findAnswerContext,
  getLatestAnswerContext,
} from '@/components/workspace/answer-sources';
import { useViewerPanel } from '@/hooks/use-viewer-panel';
import { WelcomeOnboardingDialog } from '@/components/workspace/welcome-onboarding-dialog';
import { Activity } from '@/components/ai-elements/activity';
import { ChatMessageItem } from '@/components/workspace/chat-message-item';
import {
  extractConversationDocumentIds,
  extractConversationSettings,
  extractMessageView,
  findModelLabel,
  formatCompactQuota,
  getAnswerModelId,
  mapPersistedToUiMessages,
  type GroundlyUIMessage,
} from '@/components/workspace/chat-message-view';
import { KEYS_QUERY_KEY, useKeys } from '@/hooks/use-keys';
import { useDocuments } from '@/hooks/use-documents';
import {
  CONVERSATIONS_QUERY_KEY,
  useConversations,
} from '@/hooks/use-conversations';
import { useVoiceInput } from '@/hooks/use-voice-input';
import { getErrorStatus } from '@/lib/api/http';
import { readChatIdFromUrl, setChatUrl } from '@/lib/chat-url';
import { buildSessionKeyHeaders } from '@/lib/session-keys';
import { getNeonAuthBearerToken } from '@/lib/auth/client';

interface WorkspaceShellProps {
  user: AuthUser;
  onLogout: () => Promise<void>;
  onDeleteAccount: () => Promise<void>;
}

interface FailedTurnState {
  prompt: string;
  errorMessage: string;
}

function getOnboardingStorageKey(userId: string): string {
  return `groundly:onboarding-seen:${userId}`;
}

function readOnboardingSeen(userId: string): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
  try {
    return window.localStorage.getItem(getOnboardingStorageKey(userId)) === '1';
  } catch {
    return false;
  }
}

function markOnboardingSeen(userId: string): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(getOnboardingStorageKey(userId), '1');
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function WorkspaceShell({
  user,
  onLogout,
  onDeleteAccount,
}: WorkspaceShellProps) {
  const queryClient = useQueryClient();
  const [input, setInput] = useState('');
  const [selectedModelId, setModelId] = useState<ModelId>(
    DEFAULT_CHAT_MODEL_ID
  );
  const [selectedReasoning, setReasoningEffort] = useState<ReasoningEffort>(
    DEFAULT_REASONING_EFFORT
  );
  const [activeConversationId, setActiveConversationId] = useState<
    string | null
  >(null);
  const [loadingConversationId, setLoadingConversationId] = useState<
    string | null
  >(readChatIdFromUrl);
  const [failedConversationId, setFailedConversationId] = useState<
    string | null
  >(null);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [isVaultOpen, setIsVaultOpen] = useState(false);
  const [hasDismissedWelcome, setHasDismissedWelcome] = useState<boolean>(() =>
    readOnboardingSeen(user.id)
  );
  const [isManualWelcomeOpen, setIsManualWelcomeOpen] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [lastFailedPrompt, setLastFailedPrompt] =
    useState<FailedTurnState | null>(null);
  const [expandedCitationsIds, setExpandedCitationsIds] = useState<string[]>(
    []
  );
  const [expandedUncitedIds, setExpandedUncitedIds] = useState<string[]>([]);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const lastSubmittedPromptRef = useRef<string | null>(null);
  const activeConversationIdRef = useRef<string | null>(null);
  const activeLoadRequestRef = useRef(0);
  const pendingLoadIdRef = useRef<string | null>(null);

  const panel = useViewerPanel();
  const vault = useKeys(true);
  const docs = useDocuments(true);
  const convs = useConversations(true);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: '/api/chat',
        credentials: 'include',
        // The server loads earlier turns from the database, so only the
        // newest user turn is sent. Keeps requests small in long chats.
        prepareSendMessagesRequest: ({ id, messages, body, trigger, messageId }) => {
          let lastUserIndex = -1;
          for (let i = messages.length - 1; i >= 0; i--) {
            if (messages[i]?.role === 'user') {
              lastUserIndex = i;
              break;
            }
          }
          return {
            body: {
              ...body,
              id,
              messages:
                lastUserIndex >= 0 ? messages.slice(lastUserIndex) : messages,
              trigger,
              messageId,
            },
          };
        },
        headers: async () => {
          const bearer = await getNeonAuthBearerToken();
          return {
            ...buildSessionKeyHeaders(),
            ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
          };
        },
      }),
    []
  );

  const chat = useChat<GroundlyUIMessage>({
    transport,
    onData: (dataPart) => {
      if (dataPart.type === 'data-conversation') {
        activeConversationIdRef.current = dataPart.data.id;
        setActiveConversationId(dataPart.data.id);
        setFailedConversationId(null);
        setChatUrl(dataPart.data.id, 'replace');
      }
    },
    onFinish: () => {
      lastSubmittedPromptRef.current = null;
      setLastFailedPrompt(null);
      void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: KEYS_QUERY_KEY });
      if (activeConversationIdRef.current) {
        convs.invalidateConversationMessages(activeConversationIdRef.current);
      }
    },
    onError: (err) => {
      const message = err.message || 'Failed to generate grounded response';
      toast.error(message);
      if (message.toLowerCase().includes('demo token limit')) {
        void queryClient.invalidateQueries({ queryKey: KEYS_QUERY_KEY });
        setIsVaultOpen(true);
      }
      if (lastSubmittedPromptRef.current) {
        setLastFailedPrompt({
          prompt: lastSubmittedPromptRef.current,
          errorMessage: message,
        });
      }
    },
  });

  const isStreaming =
    chat.status === 'submitted' || chat.status === 'streaming';
  useFollowStream(bottomRef, isStreaming);

  const hasDeepgramKey = vault.isProviderReady(KEY_PROVIDERS.DEEPGRAM);
  const hasAnyLlmKey =
    vault.isProviderReady(KEY_PROVIDERS.GOOGLE) ||
    vault.isProviderReady(KEY_PROVIDERS.OPENAI) ||
    vault.isProviderReady(KEY_PROVIDERS.ANTHROPIC);

  const allProviders = Object.values(KEY_PROVIDERS);
  const readyProviderCount = allProviders.filter((p) =>
    vault.isProviderReady(p)
  ).length;

  // Removing a personal key can leave a model selected that needs one.
  const modelId = vault.isModelLocked(selectedModelId)
    ? DEFAULT_CHAT_MODEL_ID
    : selectedModelId;
  const reasoningEffort = resolveSupportedReasoningEffort(
    getModelById(modelId),
    selectedReasoning
  );
  const activeModelProvider = getModelById(modelId).provider;
  const activeProviderStatus = vault.keys.find(
    (k) => k.provider === activeModelProvider
  );
  const isUsingDemoModelKey = Boolean(
    activeProviderStatus?.hasServerDemoKey &&
      !activeProviderStatus.hasUserKey &&
      !vault.sessionKeyFlags[activeModelProvider]
  );
  const demoTokenQuota = vault.demoTokenQuota;
  const demoTokenPct = demoTokenQuota
    ? Math.min(
        100,
        Math.round(
          (demoTokenQuota.used / Math.max(demoTokenQuota.limit, 1)) * 100
        )
      )
    : 0;
  const isDemoTokenExhausted = Boolean(
    isUsingDemoModelKey &&
      demoTokenQuota &&
      demoTokenQuota.used >= demoTokenQuota.limit
  );
  const isDemoTokenWarning = Boolean(
    isUsingDemoModelKey &&
      demoTokenQuota &&
      !isDemoTokenExhausted &&
      demoTokenPct >= 80
  );

  const isFirstTimeWorkspace =
    !docs.isLoading &&
    !convs.isLoading &&
    docs.documents.length === 0 &&
    convs.conversations.length === 0;
  const isWelcomeOpen =
    isManualWelcomeOpen || (!hasDismissedWelcome && isFirstTimeWorkspace);

  function handleDismissWelcome(openVaultAfter = false) {
    markOnboardingSeen(user.id);
    setHasDismissedWelcome(true);
    setIsManualWelcomeOpen(false);
    if (openVaultAfter) {
      setIsVaultOpen(true);
    }
  }

  const inputRef = useRef('');

  function updateInput(nextValue: string) {
    inputRef.current = nextValue;
    setInput(nextValue);
  }

  const voice = useVoiceInput({
    hasDeepgramKey,
    getCurrentInput: () => inputRef.current,
    onLiveInputChange: updateInput,
    onError: (message) => toast.error(message),
  });

  const { latestUsage, chatTotalTokens, chatTotalCostUsd } = useMemo<{
    latestUsage: TokenUsageMetrics | null;
    chatTotalTokens: number;
    chatTotalCostUsd: number | null;
  }>(() => {
    let latest: TokenUsageMetrics | null = null;
    let total = 0;
    let cost: number | null = 0;
    for (const msg of chat.messages) {
      if (!msg) continue;
      const view = extractMessageView(msg);
      if (view.usage) {
        latest = view.usage;
        total += view.usage.totalTokens;
        cost =
          cost === null || view.usage.costUsd === undefined
            ? null
            : cost + view.usage.costUsd;
      }
    }
    return {
      latestUsage: latest,
      chatTotalTokens: total,
      chatTotalCostUsd: cost,
    };
  }, [chat.messages]);

  /** Label of the new model, by id of the first answer it gave. */
  const modelSwitches = useMemo(() => {
    const switches = new Map<string, string>();
    let previousId: string | null = null;
    for (const msg of chat.messages) {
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
  }, [chat.messages]);

  const starterSuggestions = useMemo(() => {
    const collected: string[] = [];
    for (const doc of docs.documents) {
      const qs = doc.activeVersion?.suggestedQuestions ?? [];
      for (const q of qs) {
        if (collected.length < 4 && !collected.includes(q)) {
          collected.push(q);
        }
      }
    }
    return collected;
  }, [docs.documents]);

  const readyDocuments = useMemo(
    () => docs.documents.filter((d) => d.activeVersion !== null),
    [docs.documents]
  );

  const scopedDocumentTitles = useMemo(
    () =>
      docs.documents
        .filter((d) => selectedDocIds.includes(d.id))
        .map((d) => ({ id: d.id, title: d.title })),
    [docs.documents, selectedDocIds]
  );

  function handleModelChange(nextModelId: ModelId) {
    const nextModel = getModelById(nextModelId);
    if (nextModelId !== modelId && chat.messages.length > 0) {
      toast.info(`Next answer uses ${nextModel.label}`, {
        description:
          'It gets this chat and your documents too. Earlier answers stay as they are.',
      });
    }
    setModelId(nextModelId);
    setReasoningEffort((prev) =>
      resolveSupportedReasoningEffort(nextModel, prev)
    );
  }

  function handleSelectCitation(citation: CitationItem) {
    panel.openCitation(citation, findAnswerContext(chat.messages, citation));
  }

  function handleOpenDocument(
    doc: Pick<DocumentItem, 'id' | 'title'>,
    version: Pick<DocumentVersionItem, 'id' | 'versionNumber'>
  ) {
    setIsMobileSidebarOpen(false);
    panel.openDocument(doc, version);
  }

  const mentionOptions = useMemo(
    () =>
      readyDocuments.map((d) => ({
        id: d.id,
        title: d.title,
        detail: `v${d.activeVersion?.versionNumber ?? 1} · ${d.activeVersion?.pageCount ?? 0} pages`,
        isSelected: selectedDocIds.includes(d.id),
      })),
    [readyDocuments, selectedDocIds]
  );

  function handleMentionDocument(docId: string) {
    setSelectedDocIds((prev) => (prev.includes(docId) ? prev : [...prev, docId]));
  }

  function handleToggleSelectDocument(docId: string) {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  }

  function handleSendPrompt(
    promptText?: string,
    overrideConversationId?: string | null
  ) {
    const text = (promptText ?? input).trim();
    if (!text || isStreaming || loadingConversationId !== null) return;

    if (!hasAnyLlmKey) {
      toast.error('Add an API key in the Key Vault before chatting.');
      setIsVaultOpen(true);
      return;
    }

    if (isDemoTokenExhausted && demoTokenQuota) {
      toast.error(
        `Free demo token limit reached (${demoTokenQuota.used.toLocaleString()} / ${demoTokenQuota.limit.toLocaleString()} tokens). Add your own API key in API Keys for unlimited chats.`
      );
      setIsVaultOpen(true);
      return;
    }

    const effectiveConversationId =
      overrideConversationId !== undefined
        ? overrideConversationId
        : activeConversationId;

    // A selected document may have been deleted since this chat was used.
    const existingIds = new Set(docs.documents.map((d) => d.id));
    const scopeIds = docs.isLoading
      ? selectedDocIds
      : selectedDocIds.filter((id) => existingIds.has(id));

    lastSubmittedPromptRef.current = text;
    setLastFailedPrompt(null);
    updateInput('');
    void chat.sendMessage(
      { text },
      {
        body: {
          conversationId: effectiveConversationId ?? undefined,
          modelId,
          reasoningEffort,
          documentIds: scopeIds.length > 0 ? scopeIds : undefined,
        },
      }
    );
  }

  async function handleRegenerateMessage(assistantIndex: number) {
    if (isStreaming) return;

    let userIndex = -1;
    for (let i = assistantIndex - 1; i >= 0; i--) {
      if (chat.messages[i]?.role === 'user') {
        userIndex = i;
        break;
      }
    }
    if (userIndex < 0) return;

    const userMsg = chat.messages[userIndex];
    if (!userMsg) return;
    const promptText = extractMessageView(userMsg).text.trim();
    if (!promptText) return;

    const prevAssistant =
      userIndex > 0 ? chat.messages[userIndex - 1] : undefined;

    if (activeConversationId) {
      const prevTargetId = prevAssistant
        ? (extractMessageView(prevAssistant).persistedAssistantId ??
          prevAssistant.id)
        : null;
      try {
        await convs.rewindMutation.mutateAsync({
          conversationId: activeConversationId,
          keepUntilMessageId: prevTargetId,
        });
      } catch {
        // Proceed with local regeneration even if rewind endpoint reports a transient error
      }
      chat.setMessages(chat.messages.slice(0, userIndex));
      handleSendPrompt(promptText, activeConversationId);
      return;
    }

    chat.setMessages([]);
    handleSendPrompt(promptText, null);
  }

  function handleRetryFailedPrompt() {
    if (!lastFailedPrompt || isStreaming) return;
    const promptToRetry = lastFailedPrompt.prompt;
    setLastFailedPrompt(null);

    const lastMsg = chat.messages[chat.messages.length - 1];
    if (
      lastMsg &&
      lastMsg.role === 'user' &&
      extractMessageView(lastMsg).text.trim() === promptToRetry
    ) {
      chat.setMessages(chat.messages.slice(0, -1));
    }

    handleSendPrompt(promptToRetry);
  }

  function handleToggleCitations(messageId: string) {
    setExpandedCitationsIds((prev) =>
      prev.includes(messageId)
        ? prev.filter((id) => id !== messageId)
        : [...prev, messageId]
    );
  }

  function handleToggleUncited(messageId: string) {
    setExpandedUncitedIds((prev) =>
      prev.includes(messageId)
        ? prev.filter((id) => id !== messageId)
        : [...prev, messageId]
    );
  }

  function handleSelectConversation(convId: string) {
    if (isStreaming) {
      toast.info('Wait for the current response to finish before switching chats.');
      return;
    }
    setIsMobileSidebarOpen(false);
    if (convId === activeConversationId && chat.messages.length > 0) {
      return;
    }
    void openConversation(convId, 'push');
  }

  /** Loads a saved chat and the settings it was last used with. */
  async function openConversation(
    convId: string,
    historyMode: 'push' | 'replace'
  ) {
    if (convId === pendingLoadIdRef.current) {
      return;
    }
    const requestId = ++activeLoadRequestRef.current;
    pendingLoadIdRef.current = convId;
    setFailedConversationId(null);
    if (!convs.hasFreshConversationCache(convId)) {
      setLoadingConversationId(convId);
    }

    try {
      const persisted = await convs.loadConversationMessages(convId);
      const settings = extractConversationSettings(persisted);
      const canUseModel =
        settings !== null &&
        (await vault
          .waitForModelUsable(settings.modelId)
          .catch(() => false));
      if (requestId !== activeLoadRequestRef.current) {
        return;
      }

      activeConversationIdRef.current = convId;
      setActiveConversationId(convId);
      setChatUrl(convId, historyMode);
      setLastFailedPrompt(null);
      lastSubmittedPromptRef.current = null;
      chat.setMessages(mapPersistedToUiMessages(persisted));

      if (settings && canUseModel) {
        setModelId(settings.modelId);
        setReasoningEffort(
          resolveSupportedReasoningEffort(
            getModelById(settings.modelId),
            settings.reasoning
          )
        );
      }
      setSelectedDocIds(
        settings?.scopeDocumentIds ?? extractConversationDocumentIds(persisted)
      );
    } catch (err) {
      if (requestId !== activeLoadRequestRef.current) {
        return;
      }
      if (getErrorStatus(err) === 404) {
        toast.error('That chat does not exist or belongs to another account.');
        if (readChatIdFromUrl() === convId) {
          resetToNewChat('replace');
        }
        return;
      }
      if (readChatIdFromUrl() === convId) {
        setFailedConversationId(convId);
      } else {
        toast.error('Could not load that chat. Please try again.');
      }
    } finally {
      if (requestId === activeLoadRequestRef.current) {
        pendingLoadIdRef.current = null;
        setLoadingConversationId(null);
      }
    }
  }

  function resetToNewChat(historyMode: 'push' | 'replace') {
    activeLoadRequestRef.current += 1;
    pendingLoadIdRef.current = null;
    activeConversationIdRef.current = null;
    setLoadingConversationId(null);
    setFailedConversationId(null);
    setActiveConversationId(null);
    setLastFailedPrompt(null);
    lastSubmittedPromptRef.current = null;
    chat.setMessages([]);
    setChatUrl(null, historyMode);
  }

  function handleNewConversation() {
    if (isStreaming) {
      toast.info('Wait for the current response to finish before starting a new chat.');
      return;
    }
    resetToNewChat('push');
    setIsMobileSidebarOpen(false);
  }

  /** Shows whatever the address bar points at: first load, Back and Forward. */
  const syncWithUrl = useEffectEvent(() => {
    const urlId = readChatIdFromUrl();
    if (urlId === activeConversationIdRef.current && !failedConversationId) {
      return;
    }
    if (isStreaming) {
      setChatUrl(activeConversationIdRef.current, 'push');
      toast.info('Wait for the current response to finish before switching chats.');
      return;
    }
    if (urlId) {
      void openConversation(urlId, 'replace');
    } else {
      resetToNewChat('replace');
    }
  });

  useEffect(() => {
    const handlePopState = () => syncWithUrl();
    handlePopState();
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  async function handleRestoreCheckpoint(
    targetId: string,
    uiMessageId: string
  ) {
    if (!activeConversationId) {
      const idx = chat.messages.findIndex((m) => m.id === uiMessageId);
      if (idx >= 0) {
        chat.setMessages(chat.messages.slice(0, idx + 1));
      }
      setLastFailedPrompt(null);
      return;
    }

    try {
      await convs.rewindMutation.mutateAsync({
        conversationId: activeConversationId,
        keepUntilMessageId: targetId,
      });
      const idx = chat.messages.findIndex((m) => m.id === uiMessageId);
      if (idx >= 0) {
        chat.setMessages(chat.messages.slice(0, idx + 1));
      }
      setLastFailedPrompt(null);
      toast.success('Conversation rewound to checkpoint.');
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Failed to rewind conversation to checkpoint.'
      );
    }
  }

  async function handleDeleteConversation(convId: string) {
    await convs.deleteConversationMutation.mutateAsync(convId);
    if (activeConversationId === convId) {
      resetToNewChat('replace');
    }
    toast.success('Conversation permanently deleted.');
  }

  async function handleDeleteAccountClick() {
    const confirmed = window.confirm(
      'Permanently delete your account, all uploaded documents, vectors, chats, and saved API keys? This cannot be undone.'
    );
    if (!confirmed) return;
    await onDeleteAccount();
    toast.success('Account and all data permanently wiped.');
  }

  const sidebarContent = (
    <DocumentSidebar
      documents={docs.documents}
      conversations={convs.conversations}
      activeConversationId={activeConversationId}
      loadingConversationId={loadingConversationId}
      selectedDocumentIds={selectedDocIds}
      onToggleSelectDocument={handleToggleSelectDocument}
      onUploadFile={async (params) => docs.uploadMutation.mutateAsync(params)}
      onDeleteDocument={async (id) => {
        await docs.deleteDocumentMutation.mutateAsync(id);
        setSelectedDocIds((prev) => prev.filter((docId) => docId !== id));
      }}
      onDeleteVersion={async (params) =>
        docs.deleteVersionMutation.mutateAsync(params)
      }
      onRetryVersion={async (params) =>
        docs.retryVersionMutation.mutateAsync(params)
      }
      onActivateVersion={async (params) =>
        docs.activateVersionMutation.mutateAsync(params)
      }
      onSelectConversation={handleSelectConversation}
      onNewConversation={handleNewConversation}
      onDeleteConversation={handleDeleteConversation}
      onAskSuggestion={(q) => handleSendPrompt(q)}
      onOpenDocument={handleOpenDocument}
      isUploading={docs.uploadMutation.isPending}
    />
  );

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      {/* Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-background/95 px-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setIsMobileSidebarOpen(true)}
            className="h-8 w-8 shrink-0 lg:hidden"
            aria-label="Open documents sidebar"
          >
            <Menu className="h-4 w-4" />
          </Button>
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-foreground text-background font-mono text-sm font-bold">
            G
          </div>
          <span className="truncate text-sm font-semibold tracking-tight">
            Groundly
          </span>
          <Badge
            variant="outline"
            className="hidden sm:inline-flex shrink-0 font-mono text-[10px] font-normal"
          >
            {docs.documents.filter((d) => d.activeVersion).length} active docs
          </Badge>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {isUsingDemoModelKey && demoTokenQuota && (
            <button
              type="button"
              onClick={() => setIsVaultOpen(true)}
              title={
                isDemoTokenExhausted
                  ? `Free demo token limit reached (${demoTokenQuota.used.toLocaleString()} / ${demoTokenQuota.limit.toLocaleString()} tokens). Click to add your own API key.`
                  : `Free demo tokens used: ${demoTokenQuota.used.toLocaleString()} / ${demoTokenQuota.limit.toLocaleString()} (${demoTokenPct}%). Click to add your own API key for unlimited usage.`
              }
              aria-label="Free demo token usage"
              className={`hidden md:inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border px-2.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
                isDemoTokenExhausted
                  ? 'border-destructive/50 bg-destructive/10 text-destructive hover:bg-destructive/15'
                  : isDemoTokenWarning
                    ? 'border-amber-500/50 bg-amber-500/10 text-amber-800 hover:bg-amber-500/15 dark:text-amber-300'
                    : 'border-border/85 bg-muted/40 text-muted-foreground hover:border-foreground/30 hover:text-foreground'
              }`}
            >
              <span
                className="h-1.5 w-12 overflow-hidden rounded-full bg-border/80"
                aria-hidden="true"
              >
                <span
                  className={`block h-full rounded-full transition-all ${
                    isDemoTokenExhausted
                      ? 'bg-destructive'
                      : isDemoTokenWarning
                        ? 'bg-amber-500'
                        : 'bg-foreground/75'
                  }`}
                  style={{ width: `${demoTokenPct}%` }}
                />
              </span>
              <span className="font-mono tabular-nums">
                {isDemoTokenExhausted
                  ? 'Free limit hit'
                  : `${formatCompactQuota(demoTokenQuota.used)} / ${formatCompactQuota(demoTokenQuota.limit)} free`}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsVaultOpen(true)}
            className={`group inline-flex h-8 cursor-pointer items-center gap-1.5 sm:gap-2 rounded-full border px-2 sm:px-3 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
              hasAnyLlmKey
                ? 'border-border/85 bg-muted/45 text-foreground hover:border-foreground/30 hover:bg-muted'
                : 'border-amber-500/50 bg-amber-500/12 text-amber-800 hover:bg-amber-500/20 dark:text-amber-300'
            }`}
            aria-label="Open API Key Vault"
          >
            <span className="relative flex h-2 w-2 shrink-0">
              {!hasAnyLlmKey && (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-75" />
              )}
              <span
                className={`relative inline-flex h-2 w-2 rounded-full ${
                  hasAnyLlmKey ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
            </span>
            <KeyRound className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
            <span className="hidden sm:inline">
              {hasAnyLlmKey ? 'API Keys' : 'Add API Key'}
            </span>
            <span className="rounded-full bg-background/80 px-1.5 py-px text-[10px] tabular-nums text-muted-foreground ring-1 ring-border/70">
              {readyProviderCount}/{allProviders.length}
            </span>
          </button>

          <ThemeToggle />

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setIsManualWelcomeOpen(true)}
            className="hidden sm:inline-flex h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
            title="Workspace quick-start guide"
            aria-label="Open quick-start guide"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => void handleDeleteAccountClick()}
            className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
            title="Permanently delete account & all data"
            aria-label="Delete account"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void onLogout()}
            className="h-8 shrink-0 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
            title={user.email}
            aria-label="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Sign out</span>
          </Button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="hidden min-h-0 w-72 shrink-0 lg:block xl:w-80">
          {sidebarContent}
        </div>

        <Sheet
          open={isMobileSidebarOpen}
          onOpenChange={setIsMobileSidebarOpen}
        >
          <SheetContent side="left" className="w-80 p-0">
            <SheetTitle className="sr-only">Documents and Chats</SheetTitle>
            {sidebarContent}
          </SheetContent>
        </Sheet>

        {/* Chat Canvas */}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <ChatToolbar
            isPanelDocked={panel.isDocked}
            isPanelOpen={panel.isPanelOpen}
            onTogglePanel={panel.toggle}
            toggleRef={panel.toggleRef}
            readyDocuments={readyDocuments}
            selectedDocumentIds={selectedDocIds}
            onToggleDocument={handleToggleSelectDocument}
            onClearDocuments={() => setSelectedDocIds([])}
          />
          {!hasAnyLlmKey && (
            <div className="flex items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs">
              <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>
                  No LLM API key active yet. Add a free Google Gemini or OpenAI
                  key in the Key Vault (encrypted or session-only, 1-click
                  delete).
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setIsVaultOpen(true)}
                className="h-7 shrink-0 text-xs"
              >
                Open Key Vault
              </Button>
            </div>
          )}

          <ScrollArea className="min-h-0 flex-1">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6 xl:max-w-4xl">
              {loadingConversationId !== null ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="space-y-4 py-6"
                >
                  <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Fetching conversation messages…</span>
                  </div>
                  <div className="flex justify-end">
                    <div className="h-10 w-64 max-w-[75%] animate-pulse rounded-2xl bg-muted/80" />
                  </div>
                  <div className="space-y-3 rounded-2xl border border-border/60 bg-card/70 p-5">
                    <div className="h-3.5 w-44 animate-pulse rounded bg-muted" />
                    <div className="space-y-2 pt-1">
                      <div className="h-3.5 w-full animate-pulse rounded bg-muted/80" />
                      <div className="h-3.5 w-11/12 animate-pulse rounded bg-muted/80" />
                      <div className="h-3.5 w-4/5 animate-pulse rounded bg-muted/70" />
                    </div>
                  </div>
                </div>
              ) : failedConversationId !== null ? (
                <div
                  role="alert"
                  className="flex flex-col items-center gap-4 py-14 text-center"
                >
                  <p className="text-sm text-muted-foreground">
                    This chat could not be loaded. Check your connection and try
                    again.
                  </p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() =>
                        void openConversation(failedConversationId, 'replace')
                      }
                    >
                      <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                      Try again
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleNewConversation}
                    >
                      New chat
                    </Button>
                  </div>
                </div>
              ) : chat.messages.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-14 text-center space-y-5">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-muted/40">
                    <Sparkles className="h-5 w-5 text-foreground/80" />
                  </div>
                  <div className="space-y-1.5 max-w-md">
                    <h1 className="text-xl font-semibold tracking-tight">
                      Ask your documents anything
                    </h1>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Every answer is retrieved via hybrid vector + lexical
                      search strictly from your active document versions,
                      grounded with clickable citations, and hardened against
                      untrusted document injections.
                    </p>
                  </div>

                  {starterSuggestions.length > 0 ? (
                    <div className="w-full min-w-0 max-w-2xl space-y-2.5 pt-2">
                      <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                        Suggested from your uploaded documents
                      </p>
                      <div className="w-full min-w-0">
                        <SuggestionsBar
                          suggestions={starterSuggestions}
                          onSelect={(q) => handleSendPrompt(q)}
                          isDisabled={isStreaming}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 rounded-full border border-border/80 bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
                      <FileText className="h-3.5 w-3.5" />
                      <span>
                        Upload a PDF, DOCX, CSV, or Markdown file in the sidebar
                        to get started
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                chat.messages.map((msg, index) => (
                  <ChatMessageItem
                    key={msg.id}
                    msg={msg}
                    index={index}
                    switchedToModel={modelSwitches.get(msg.id) ?? null}
                    messageCount={chat.messages.length}
                    isStreaming={isStreaming}
                    isCitationsExpanded={expandedCitationsIds.includes(msg.id)}
                    isUncitedExpanded={expandedUncitedIds.includes(msg.id)}
                    isRewindPending={convs.rewindMutation.isPending}
                    onToggleCitations={handleToggleCitations}
                    onToggleUncited={handleToggleUncited}
                    onSelectCitation={handleSelectCitation}
                    onRegenerate={(i) => void handleRegenerateMessage(i)}
                    onRestoreCheckpoint={(targetId, uiId) =>
                      void handleRestoreCheckpoint(targetId, uiId)
                    }
                  />
                ))
              )}
              {isStreaming && chat.messages.at(-1)?.role === 'user' && (
                <Activity
                  steps={[]}
                  reasoning=""
                  citations={[]}
                  isLive
                  hasAnswer={false}
                  onSelectCitation={handleSelectCitation}
                />
              )}
              <div ref={bottomRef} />
            </div>
          </ScrollArea>

          {/* Bottom Composer */}
          <div className="shrink-0 border-t border-border/70 bg-background/95 px-3 py-3 sm:px-6">
            <div className="mx-auto max-w-3xl space-y-2 xl:max-w-4xl">
              {isDemoTokenExhausted && demoTokenQuota && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  <div className="flex items-center gap-2 min-w-0">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Free token limit reached (
                      {demoTokenQuota.used.toLocaleString()} /{' '}
                      {demoTokenQuota.limit.toLocaleString()} tokens). Add your
                      own API key for unlimited chats.
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setIsVaultOpen(true)}
                    className="h-7 shrink-0 border-destructive/40 bg-background/80 px-2.5 text-[11px] text-destructive hover:bg-destructive hover:text-destructive-foreground"
                  >
                    <KeyRound className="mr-1 h-3 w-3" />
                    Add API Key
                  </Button>
                </div>
              )}

              {lastFailedPrompt && !isStreaming && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  <div className="flex items-center gap-2 min-w-0">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      Last turn failed: {lastFailedPrompt.errorMessage}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleRetryFailedPrompt}
                      className="h-6 border-destructive/30 bg-background/80 px-2 text-[11px] text-destructive hover:bg-destructive hover:text-destructive-foreground"
                    >
                      <RotateCcw className="mr-1 h-3 w-3" />
                      Retry
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={() => setLastFailedPrompt(null)}
                      className="h-6 w-6 text-destructive/80 hover:text-destructive"
                      aria-label="Dismiss failed turn notice"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              )}

              <PromptInput
                value={input}
                onChange={updateInput}
                onSubmit={() => handleSendPrompt()}
                onStop={() => chat.stop()}
                isStreaming={isStreaming}
                modelId={modelId}
                onModelChange={handleModelChange}
                reasoningEffort={reasoningEffort}
                onReasoningChange={setReasoningEffort}
                isProviderReady={vault.isProviderReady}
                isModelLocked={vault.isModelLocked}
                onOpenVault={() => setIsVaultOpen(true)}
                scopedDocumentTitles={scopedDocumentTitles}
                onRemoveScopedDoc={handleToggleSelectDocument}
                mentionOptions={mentionOptions}
                onMentionDocument={handleMentionDocument}
                isRecording={voice.isRecording}
                isTranscribing={voice.isTranscribing}
                voiceMode={voice.voiceMode}
                elapsedSeconds={voice.elapsedSeconds}
                audioLevels={voice.audioLevels}
                hasDeepgramKey={hasDeepgramKey}
                onToggleVoice={() => void voice.toggleRecording()}
                contextUsage={latestUsage}
                chatTotalTokens={chatTotalTokens}
                chatTotalCostUsd={chatTotalCostUsd}
              />
            </div>
          </div>
        </main>

        {panel.isPanelOpen && panel.dockedWidth !== null && (
          <ViewerPanel
            width={panel.dockedWidth}
            target={panel.target}
            sources={panel.sources}
            sourceIndex={panel.sourceIndex}
            latest={getLatestAnswerContext(chat.messages)}
            onOpenCitation={panel.openCitation}
            onOpenSource={panel.openSource}
            onOpenWholeDocument={panel.openWholeDocument}
            onClose={panel.close}
          />
        )}
      </div>

      <WelcomeOnboardingDialog
        isOpen={isWelcomeOpen}
        onDismiss={() => handleDismissWelcome(false)}
        onConfigureKeys={() => handleDismissWelcome(true)}
        demoTokenQuota={vault.demoTokenQuota}
        demoLlamaParseQuota={vault.demoLlamaParseQuota}
      />

      <KeyVaultDialog
        isOpen={isVaultOpen}
        onOpenChange={setIsVaultOpen}
        keys={vault.keys}
        demoTokenQuota={vault.demoTokenQuota}
        demoLlamaParseQuota={vault.demoLlamaParseQuota}
        sessionKeyFlags={vault.sessionKeyFlags}
        onSaveEncrypted={(inputData) =>
          vault.saveKeyMutation.mutateAsync(inputData)
        }
        onSaveSessionOnly={vault.saveSessionKey}
        onDeleteKey={(provider) => vault.deleteKeyMutation.mutateAsync(provider)}
        onDeleteSessionKey={vault.removeSessionKey}
        onTestKey={(params) => vault.testKeyMutation.mutateAsync(params)}
        isBusy={
          vault.saveKeyMutation.isPending || vault.deleteKeyMutation.isPending
        }
      />

      <DocumentViewer
        target={panel.isDocked ? null : panel.target}
        onClose={panel.close}
        footer={createViewerFooter({
          target: panel.target,
          sources: panel.sources,
          sourceIndex: panel.sourceIndex,
          onOpenSource: panel.openSource,
          onOpenWholeDocument: panel.openWholeDocument,
        })}
      />
    </div>
  );
}
