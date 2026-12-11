'use client';

import { useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, type UIMessage } from 'ai';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  FileText,
  HelpCircle,
  KeyRound,
  Loader2,
  LogOut,
  Menu,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  CONFIDENCE_LEVELS,
  DEFAULT_CHAT_MODEL_ID,
  DEFAULT_REASONING_EFFORT,
  KEY_PROVIDERS,
  getModelById,
  resolveSupportedReasoningEffort,
  type AuthUser,
  type CitationItem,
  type CitationVerification,
  type ConfidenceLevel,
  type MessageIdsPayload,
  type ModelId,
  type PersistedMessage,
  type ReasoningEffort,
  type TokenUsageMetrics,
  type TraceStep,
} from '@verilens/shared';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { ThemeToggle } from '@/components/ui/theme-toggle';
import { TracePanel } from '@/components/ai-elements/trace';
import { ReasoningBlock } from '@/components/ai-elements/reasoning';
import { CitedMarkdown } from '@/components/ai-elements/inline-citation';
import { SuggestionsBar } from '@/components/ai-elements/suggestions';
import { CheckpointDivider } from '@/components/ai-elements/checkpoint';
import {
  CopyActionButton,
  MessageAction,
  MessageActions,
} from '@/components/ai-elements/message-actions';
import { PromptInput } from '@/components/ai-elements/prompt-input';
import { KeyVaultDialog } from '@/components/vault/key-vault-dialog';
import { DocumentSidebar } from '@/components/documents/document-sidebar';
import { SourceDrawer } from '@/components/documents/source-drawer';
import { WelcomeOnboardingDialog } from '@/components/workspace/welcome-onboarding-dialog';
import { KEYS_QUERY_KEY, useKeys } from '@/hooks/use-keys';
import { useDocuments } from '@/hooks/use-documents';
import {
  CONVERSATIONS_QUERY_KEY,
  useConversations,
} from '@/hooks/use-conversations';
import { useVoiceInput } from '@/hooks/use-voice-input';
import { buildSessionKeyHeaders } from '@/lib/session-keys';
import { getNeonAuthBearerToken } from '@/lib/auth/client';

export type VeriLensUIMessage = UIMessage<
  never,
  {
    conversation: { id: string; title: string };
    trace: TraceStep;
    citations: { items: CitationItem[]; confidence: ConfidenceLevel };
    usage: TokenUsageMetrics;
    verification: CitationVerification;
    messageIds: MessageIdsPayload;
  }
>;

interface WorkspaceShellProps {
  user: AuthUser;
  onLogout: () => Promise<void>;
  onDeleteAccount: () => Promise<void>;
}

interface ExtractedMessageView {
  text: string;
  reasoning: string;
  trace: TraceStep[];
  citations: CitationItem[];
  confidence: ConfidenceLevel | null;
  usage: TokenUsageMetrics | null;
  verification: CitationVerification | null;
  persistedAssistantId: string | null;
}

interface FailedTurnState {
  prompt: string;
  errorMessage: string;
}

interface VerificationNotice {
  label: string;
  title: string;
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

function formatCompactQuota(value: number): string {
  if (value >= 1000) {
    const thousands = value / 1000;
    const formatted =
      thousands >= 10 || Number.isInteger(thousands)
        ? Math.round(thousands).toString()
        : thousands.toFixed(1);
    return `${formatted}k`;
  }
  return value.toLocaleString();
}

function getVerificationNotice(
  verification: CitationVerification | null
): VerificationNotice | null {
  if (!verification || verification.wasSelfAbstained) {
    return null;
  }

  const details: string[] = [];
  if (verification.invalidIndices.length > 0) {
    details.push(
      `Invalid citation reference(s): [${verification.invalidIndices.join(', ')}]`
    );
  }
  if (verification.unverifiedNumbers.length > 0) {
    const sample = verification.unverifiedNumbers.slice(0, 5).join(', ');
    details.push(`Unverified figure(s): ${sample}`);
  }
  if (verification.hasUncitedFactualClaims) {
    details.push('Contains factual statement(s) without inline citations');
  }

  if (details.length === 0) {
    return null;
  }

  const label =
    verification.invalidIndices.length > 0
      ? 'Invalid citation'
      : verification.unverifiedNumbers.length > 0
        ? 'Verify figures'
        : 'Uncited claim detected';

  return {
    label,
    title: details.join(' · '),
  };
}

function extractMessageView(msg: VeriLensUIMessage): ExtractedMessageView {
  let text = '';
  let reasoning = '';
  const traceMap = new Map<string, TraceStep>();
  let citations: CitationItem[] = [];
  let confidence: ConfidenceLevel | null = null;
  let usage: TokenUsageMetrics | null = null;
  let verification: CitationVerification | null = null;
  let persistedAssistantId: string | null = null;

  for (const part of msg.parts) {
    if (part.type === 'text') {
      text += part.text;
    } else if (part.type === 'reasoning') {
      reasoning += part.text;
    } else if (part.type === 'data-trace') {
      traceMap.set(part.data.id, part.data);
    } else if (part.type === 'data-citations') {
      citations = part.data.items;
      confidence = part.data.confidence;
    } else if (part.type === 'data-usage') {
      usage = part.data;
    } else if (part.type === 'data-verification') {
      verification = part.data;
    } else if (part.type === 'data-messageIds') {
      persistedAssistantId = part.data.assistantMessageId;
    }
  }

  return {
    text,
    reasoning,
    trace: Array.from(traceMap.values()),
    citations,
    confidence,
    usage,
    verification,
    persistedAssistantId,
  };
}

function extractConversationDocumentIds(
  persisted: PersistedMessage[]
): string[] {
  const seen = new Set<string>();
  for (const msg of persisted) {
    for (const citation of msg.citations) {
      if (citation.documentId) {
        seen.add(citation.documentId);
      }
    }
  }
  return Array.from(seen);
}

function mapPersistedToUiMessages(
  persisted: PersistedMessage[]
): VeriLensUIMessage[] {
  return persisted.map((m) => {
    const parts: VeriLensUIMessage['parts'] = [];
    for (const step of m.trace) {
      parts.push({ type: 'data-trace', data: step });
    }
    if (m.citations.length > 0 || m.confidence) {
      parts.push({
        type: 'data-citations',
        data: {
          items: m.citations,
          confidence: m.confidence ?? CONFIDENCE_LEVELS.MEDIUM,
        },
      });
    }
    if (m.reasoning) {
      parts.push({ type: 'reasoning', text: m.reasoning });
    }
    parts.push({ type: 'text', text: m.content });
    if (m.usage) {
      parts.push({ type: 'data-usage', data: m.usage });
    }
    return {
      id: m.id,
      role: m.role,
      parts,
    };
  });
}

export function WorkspaceShell({
  user,
  onLogout,
  onDeleteAccount,
}: WorkspaceShellProps) {
  const queryClient = useQueryClient();
  const [input, setInput] = useState('');
  const [modelId, setModelId] = useState<ModelId>(DEFAULT_CHAT_MODEL_ID);
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>(
    DEFAULT_REASONING_EFFORT
  );
  const [activeConversationId, setActiveConversationId] = useState<
    string | null
  >(null);
  const [loadingConversationId, setLoadingConversationId] = useState<
    string | null
  >(null);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [activeCitation, setActiveCitation] = useState<CitationItem | null>(
    null
  );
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

  const vault = useKeys(true);
  const docs = useDocuments(true);
  const convs = useConversations(true);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: '/api/chat',
        credentials: 'include',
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

  const chat = useChat<VeriLensUIMessage>({
    transport,
    onData: (dataPart) => {
      if (dataPart.type === 'data-conversation') {
        activeConversationIdRef.current = dataPart.data.id;
        setActiveConversationId(dataPart.data.id);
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
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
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

  const hasDeepgramKey = vault.isProviderReady(KEY_PROVIDERS.DEEPGRAM);
  const hasAnyLlmKey =
    vault.isProviderReady(KEY_PROVIDERS.GOOGLE) ||
    vault.isProviderReady(KEY_PROVIDERS.OPENAI) ||
    vault.isProviderReady(KEY_PROVIDERS.ANTHROPIC);

  const allProviders = Object.values(KEY_PROVIDERS);
  const readyProviderCount = allProviders.filter((p) =>
    vault.isProviderReady(p)
  ).length;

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

  const latestUsage = useMemo<TokenUsageMetrics | null>(() => {
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      const msg = chat.messages[i];
      if (!msg) continue;
      const view = extractMessageView(msg);
      if (view.usage) return view.usage;
    }
    return null;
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

  const scopedDocumentTitles = useMemo(
    () =>
      docs.documents
        .filter((d) => selectedDocIds.includes(d.id))
        .map((d) => ({ id: d.id, title: d.title })),
    [docs.documents, selectedDocIds]
  );

  function handleModelChange(nextModelId: ModelId) {
    setModelId(nextModelId);
    const nextModel = getModelById(nextModelId);
    setReasoningEffort((prev) =>
      resolveSupportedReasoningEffort(nextModel, prev)
    );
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
    if (!text || isStreaming) return;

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
          documentIds: selectedDocIds.length > 0 ? selectedDocIds : undefined,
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

    if (prevAssistant && activeConversationId) {
      const prevView = extractMessageView(prevAssistant);
      const prevTargetId = prevView.persistedAssistantId ?? prevAssistant.id;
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
    activeConversationIdRef.current = null;
    setActiveConversationId(null);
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

  async function handleSelectConversation(convId: string) {
    if (isStreaming) {
      toast.info('Wait for the current response to finish before switching chats.');
      return;
    }

    // Ignore redundant clicks on the already-loaded conversation or an in-flight load of the same chat
    if (convId === loadingConversationId) {
      return;
    }
    if (
      convId === activeConversationId &&
      loadingConversationId === null &&
      chat.messages.length > 0
    ) {
      setIsMobileSidebarOpen(false);
      return;
    }

    const requestId = ++activeLoadRequestRef.current;
    const isCached = convs.hasFreshConversationCache(convId);

    if (!isCached) {
      setLoadingConversationId(convId);
    }

    try {
      const persisted = await convs.loadConversationMessages(convId);
      if (requestId !== activeLoadRequestRef.current) {
        return;
      }
      activeConversationIdRef.current = convId;
      setActiveConversationId(convId);
      setLastFailedPrompt(null);
      lastSubmittedPromptRef.current = null;
      chat.setMessages(mapPersistedToUiMessages(persisted));

      const referencedDocIds = extractConversationDocumentIds(persisted);
      if (referencedDocIds.length > 0) {
        const availableIds = new Set(docs.documents.map((d) => d.id));
        const nextSelected =
          availableIds.size > 0
            ? referencedDocIds.filter((id) => availableIds.has(id))
            : referencedDocIds;
        if (nextSelected.length > 0) {
          setSelectedDocIds(nextSelected);
        }
      }

      setIsMobileSidebarOpen(false);
    } catch (err) {
      if (requestId !== activeLoadRequestRef.current) {
        return;
      }
      toast.error(
        err instanceof Error ? err.message : 'Could not load conversation'
      );
    } finally {
      if (requestId === activeLoadRequestRef.current) {
        setLoadingConversationId(null);
      }
    }
  }

  function handleNewConversation() {
    activeLoadRequestRef.current += 1;
    activeConversationIdRef.current = null;
    setLoadingConversationId(null);
    setActiveConversationId(null);
    setLastFailedPrompt(null);
    lastSubmittedPromptRef.current = null;
    chat.setMessages([]);
    setIsMobileSidebarOpen(false);
  }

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
      handleNewConversation();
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
      onSelectConversation={(id) => void handleSelectConversation(id)}
      onNewConversation={handleNewConversation}
      onDeleteConversation={handleDeleteConversation}
      onAskSuggestion={(q) => handleSendPrompt(q)}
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
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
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
                chat.messages.map((msg, index) => {
                  const view = extractMessageView(msg);
                  const isLastMessage = index === chat.messages.length - 1;
                  const isAssistant = msg.role === 'assistant';
                  const isAbstained =
                    view.confidence === CONFIDENCE_LEVELS.ABSTAINED ||
                    Boolean(view.verification?.wasSelfAbstained);
                  const verificationNotice = getVerificationNotice(
                    view.verification
                  );
                  const citedSources = view.verification
                    ? view.citations.filter((c) =>
                        view.verification?.citedIndices.includes(c.index)
                      )
                    : view.citations;
                  const uncitedSources = view.verification
                    ? view.citations.filter(
                        (c) =>
                          !view.verification?.citedIndices.includes(c.index)
                      )
                    : [];
                  const isCitationsExpanded = expandedCitationsIds.includes(
                    msg.id
                  );
                  const isUncitedExpanded = expandedUncitedIds.includes(msg.id);
                  const checkpointTargetId =
                    view.persistedAssistantId ?? msg.id;

                  return (
                    <div key={msg.id} className="space-y-3">
                      {msg.role === 'user' ? (
                        <div className="group flex items-center justify-end gap-1.5">
                          <div className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                            <CopyActionButton
                              text={view.text}
                              tooltip="Copy prompt"
                              className="h-7 w-7 px-0"
                            />
                          </div>
                          <div className="max-w-[85%] rounded-2xl bg-foreground px-4 py-2.5 font-prose text-[14.5px] leading-relaxed text-background">
                            {view.text}
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          <TracePanel
                            steps={view.trace}
                            isStreaming={isStreaming && isLastMessage}
                          />

                          <ReasoningBlock
                            reasoning={view.reasoning}
                            isStreaming={
                              isStreaming &&
                              isLastMessage &&
                              view.text.length === 0
                            }
                          />

                          <div className="rounded-2xl border border-border/75 bg-card px-5 py-4.5 sm:px-6 sm:py-5 shadow-2xs space-y-4">
                            <CitedMarkdown
                              content={
                                view.text ||
                                (isStreaming && isLastMessage ? '…' : '')
                              }
                              citations={view.citations}
                              onSelectCitation={setActiveCitation}
                            />

                            {(view.citations.length > 0 ||
                              isAbstained ||
                              verificationNotice !== null) && (
                              <div className="space-y-2.5 border-t border-border/60 pt-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {isAbstained ? (
                                      <Badge
                                        variant="outline"
                                        className="gap-1 border-amber-500/40 text-[10px] text-amber-700 dark:text-amber-400"
                                      >
                                        <ShieldAlert className="h-3 w-3" />
                                        Abstained — insufficient source evidence
                                      </Badge>
                                    ) : (
                                      (citedSources.length > 0 ||
                                        uncitedSources.length > 0) && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleToggleCitations(msg.id)
                                          }
                                          aria-expanded={isCitationsExpanded}
                                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-muted/40 px-2.5 py-1 font-mono text-[10.5px] font-medium text-foreground/85 transition-colors hover:border-foreground/35 hover:bg-muted"
                                        >
                                          <FileText className="h-3 w-3 text-muted-foreground" />
                                          <span>
                                            {citedSources.length > 0
                                              ? `${citedSources.length} ${
                                                  citedSources.length === 1
                                                    ? 'citation'
                                                    : 'citations'
                                                }`
                                              : `${uncitedSources.length} retrieved`}
                                          </span>
                                          <ChevronDown
                                            className={`h-3 w-3 text-muted-foreground transition-transform duration-200 ${
                                              isCitationsExpanded
                                                ? 'rotate-180'
                                                : 'rotate-0'
                                            }`}
                                          />
                                        </button>
                                      )
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2">
                                    {verificationNotice && (
                                      <Badge
                                        variant="outline"
                                        title={verificationNotice.title}
                                        className="gap-1 border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-400"
                                      >
                                        <AlertTriangle className="h-3 w-3" />
                                        {verificationNotice.label}
                                      </Badge>
                                    )}

                                    {view.confidence && !isAbstained && (
                                      <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                                        <ShieldCheck className="h-3 w-3" />
                                        {view.confidence} grounding
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {!isAbstained && isCitationsExpanded && (
                                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                    {citedSources.map((c) => (
                                      <button
                                        key={c.chunkId}
                                        type="button"
                                        onClick={() => setActiveCitation(c)}
                                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border/80 bg-muted/40 px-2 py-0.5 font-mono text-[10px] text-foreground/85 transition-colors hover:border-foreground/40 hover:bg-muted"
                                      >
                                        <span className="font-semibold">
                                          [{c.index}]
                                        </span>
                                        <span className="max-w-36 truncate">
                                          {c.documentTitle}
                                        </span>
                                        <span className="text-muted-foreground">
                                          v{c.versionNumber}·p.{c.pageNumber}
                                        </span>
                                      </button>
                                    ))}

                                    {uncitedSources.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleToggleUncited(msg.id)
                                        }
                                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-dashed border-border/70 px-2 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                                        title="Retrieved context passages not explicitly cited in this answer"
                                      >
                                        {isUncitedExpanded
                                          ? 'Hide retrieved'
                                          : `+${uncitedSources.length} retrieved`}
                                      </button>
                                    )}

                                    {isUncitedExpanded &&
                                      uncitedSources.map((c) => (
                                        <button
                                          key={c.chunkId}
                                          type="button"
                                          onClick={() => setActiveCitation(c)}
                                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-dashed border-border/70 bg-muted/20 px-2 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                                        >
                                          <span>[{c.index}]</span>
                                          <span className="max-w-36 truncate">
                                            {c.documentTitle}
                                          </span>
                                          <span>
                                            v{c.versionNumber}·p.{c.pageNumber}
                                          </span>
                                        </button>
                                      ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>

                          {!(isStreaming && isLastMessage) &&
                            view.text.trim().length > 0 && (
                              <MessageActions className="px-1">
                                <CopyActionButton
                                  text={view.text}
                                  tooltip="Copy answer"
                                  showLabel
                                />

                                <MessageAction
                                  label="Regenerate response"
                                  tooltip="Regenerate response"
                                  onClick={() =>
                                    void handleRegenerateMessage(index)
                                  }
                                  disabled={
                                    isStreaming ||
                                    convs.rewindMutation.isPending
                                  }
                                >
                                  <RefreshCw className="h-3.5 w-3.5" />
                                  <span>Regenerate</span>
                                </MessageAction>

                                {citedSources.length > 0 && (
                                  <MessageAction
                                    label="Inspect cited sources"
                                    tooltip="Open cited source passage"
                                    onClick={() => {
                                      const firstSource = citedSources[0];
                                      if (firstSource) {
                                        setActiveCitation(firstSource);
                                      }
                                    }}
                                  >
                                    <BookOpen className="h-3.5 w-3.5" />
                                    <span>Inspect sources</span>
                                  </MessageAction>
                                )}
                              </MessageActions>
                            )}

                          {isAssistant &&
                            !isLastMessage &&
                            !isStreaming && (
                              <CheckpointDivider
                                onRestore={() =>
                                  void handleRestoreCheckpoint(
                                    checkpointTargetId,
                                    msg.id
                                  )
                                }
                                isRestoring={convs.rewindMutation.isPending}
                              />
                            )}
                        </div>
                      )}
                    </div>
                  );
                })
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
                onOpenVault={() => setIsVaultOpen(true)}
                scopedDocumentTitles={scopedDocumentTitles}
                onRemoveScopedDoc={handleToggleSelectDocument}
                isRecording={voice.isRecording}
                isTranscribing={voice.isTranscribing}
                voiceMode={voice.voiceMode}
                elapsedSeconds={voice.elapsedSeconds}
                audioLevels={voice.audioLevels}
                hasDeepgramKey={hasDeepgramKey}
                onToggleVoice={() => void voice.toggleRecording()}
                contextUsage={latestUsage}
              />
            </div>
          </div>
        </main>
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

      <SourceDrawer
        citation={activeCitation}
        onClose={() => setActiveCitation(null)}
      />
    </div>
  );
}
