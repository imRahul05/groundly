'use client';

import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { type Chat } from '@ai-sdk/react';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, Menu, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import {
  DEFAULT_CHAT_MODEL_ID,
  DEFAULT_REASONING_EFFORT,
  KEY_PROVIDERS,
  LLM_PROVIDERS,
  MODEL_IDS,
  getModelById,
  resolveSupportedReasoningEffort,
  type AuthUser,
  type CitationItem,
  type DocumentItem,
  type DocumentVersionItem,
  type ModelId,
  type ReasoningEffort,
  type ScopedVersionRef,
  type VisionMode,
} from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { useFollowStream } from '@/hooks/use-follow-stream';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { PromptInput } from '@/components/ai-elements/prompt-input';
import { AccountPanel } from '@/components/workspace/account-panel';
import { AccessKeysPanel } from '@/components/workspace/access-keys-panel';
import { KeyVaultPanel } from '@/components/vault/key-vault-panel';
import dynamic from 'next/dynamic';
import { CommandPalette } from '@/components/workspace/command-palette';
import { useWorkspaceShortcuts } from '@/hooks/use-workspace-shortcuts';
import { WorkspaceSidebar } from '@/components/workspace/workspace-sidebar';
import { KeyboardShortcutsPanel } from '@/components/workspace/keyboard-shortcuts-panel';
import {
  SETTINGS_SECTIONS,
  SettingsDialog,
  type SettingsSection,
} from '@/components/workspace/settings-dialog';
import { DocumentViewer } from '@/components/documents/document-viewer';
import { VisionSettingsPanel } from '@/components/workspace/vision-settings-panel';
import { useChatAttachments } from '@/hooks/use-chat-attachments';
import { useDocumentUpload } from '@/hooks/use-document-upload';
import { useWorkspaceScope } from '@/hooks/use-workspace-scope';
import {
  readStoredVisionMode,
  writeStoredVisionMode,
} from '@/lib/vision-settings';
import { ChatToolbar } from '@/components/workspace/chat-toolbar';
import { OverviewCard } from '@/components/workspace/overview-card';
import { summarizeChatOverview } from '@/components/workspace/chat-overview';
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
import { ChatThread } from '@/components/workspace/chat-thread';
import {
  ComposerNotices,
  isFreeLimitMessage,
  type FailedTurn,
} from '@/components/workspace/composer-notices';
import { summarizeChatUsage } from '@/components/workspace/chat-usage';
import { useScrollDistance } from '@/hooks/use-scroll-distance';
import { useChatSessions } from '@/hooks/use-chat-sessions';
import { readStoredFlag, writeStoredFlag } from '@/lib/safe-storage';
import {
  extractConversationDocumentIds,
  extractConversationSettings,
  extractMessageView,
  mapPersistedToUiMessages,
  type GroundlyUIMessage,
} from '@/components/workspace/chat-message-view';
import { KEYS_QUERY_KEY, useKeys } from '@/hooks/use-keys';
import { useDocuments } from '@/hooks/use-documents';
import {
  CONVERSATIONS_QUERY_KEY,
  useConversations,
} from '@/hooks/use-conversations';
import { USAGE_QUERY_KEY } from '@/hooks/use-usage-summary';
import { useVoiceInput } from '@/hooks/use-voice-input';
import { getErrorStatus } from '@/lib/api/http';
import { LIBRARY_PATH, readChatIdFromUrl, setChatUrl } from '@/lib/chat-url';
import { cn } from '@/lib/utils';

const SIDEBAR_STORAGE_KEY = 'groundly:sidebar-open';
const OVERVIEW_STORAGE_KEY = 'groundly:overview-open';
/** The Overview floats on the chat page; the text keeps clear of it and the gap around it. */
const OVERVIEW_WIDTH = 288;
const OVERVIEW_GAP = 12;

// Loaded only when their settings section is opened.
const UsagePanel = dynamic(
  () =>
    import('@/components/workspace/usage-panel').then((m) => m.UsagePanel),
  { ssr: false }
);
const AppearancePanel = dynamic(
  () =>
    import('@/components/workspace/appearance-panel').then(
      (m) => m.AppearancePanel
    ),
  { ssr: false }
);

// Loaded only when the Library is opened.
const DocumentLibrary = dynamic(
  () =>
    import('@/components/documents/document-library').then(
      (module) => module.DocumentLibrary
    ),
  { ssr: false }
);

interface WorkspaceShellProps {
  user: AuthUser;
  onLogout: () => Promise<void>;
  onDeleteAccount: () => Promise<void>;
}

/** The server sends `{"error": "..."}`; show the sentence, not the JSON. */
function readErrorReason(raw: string): string {
  try {
    const parsed: { error?: string } = JSON.parse(raw);
    if (typeof parsed.error === 'string' && parsed.error) return parsed.error;
  } catch {
    // Not JSON: it is already a sentence.
  }
  return raw || 'Failed to generate grounded response';
}

function focusComposer(): void {
  document
    .querySelector<HTMLTextAreaElement>('#groundly-composer textarea')
    ?.focus();
}

function getOnboardingStorageKey(userId: string): string {
  return `groundly:onboarding-seen:${userId}`;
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
  const [visionMode, setVisionMode] = useState<VisionMode>(readStoredVisionMode);
  const [activeConversationId, setActiveConversationId] = useState<
    string | null
  >(null);
  const [loadingConversationId, setLoadingConversationId] = useState<
    string | null
  >(readChatIdFromUrl);
  const [failedConversationId, setFailedConversationId] = useState<
    string | null
  >(null);
  const [settingsSection, setSettingsSection] =
    useState<SettingsSection | null>(null);
  const [hasDismissedWelcome, setHasDismissedWelcome] = useState<boolean>(() =>
    readStoredFlag(getOnboardingStorageKey(user.id)) ?? false
  );
  const [isManualWelcomeOpen, setIsManualWelcomeOpen] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const router = useRouter();
  const isLibraryOpen = usePathname() === LIBRARY_PATH;
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(
    () => readStoredFlag(SIDEBAR_STORAGE_KEY) ?? true
  );
  const [isOverviewOpen, setIsOverviewOpen] = useState<boolean>(
    () => readStoredFlag(OVERVIEW_STORAGE_KEY) ?? true
  );
  const [lastFailedPrompt, setLastFailedPrompt] =
    useState<FailedTurn | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const lastSubmittedPromptRef = useRef<string | null>(null);
  const activeConversationIdRef = useRef<string | null>(null);
  const activeLoadRequestRef = useRef(0);
  const pendingLoadIdRef = useRef<string | null>(null);

  const panel = useViewerPanel(isLibraryOpen ? 'library' : 'chat');
  const vault = useKeys(true);
  const docs = useDocuments(true);
  const scope = useWorkspaceScope(docs.documents);
  const attachments = useChatAttachments();
  const chatUpload = useDocumentUpload();
  const convs = useConversations(true);

  const sessions = useChatSessions({
    onConversationCreated: (convId, isActiveSession) => {
      void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_QUERY_KEY });
      if (isActiveSession) {
        activeConversationIdRef.current = convId;
        setActiveConversationId(convId);
        setFailedConversationId(null);
        setChatUrl(convId, 'replace');
      }
    },
    onSessionFinish: ({ conversationId, isActiveSession, isError }) => {
      // A failed turn keeps its prompt, so "Try again" can send it.
      if (isActiveSession && !isError) {
        lastSubmittedPromptRef.current = null;
        setLastFailedPrompt(null);
      }
      void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_QUERY_KEY });
      void queryClient.invalidateQueries({ queryKey: KEYS_QUERY_KEY });
      // The Usage window reads fresh numbers the next time it opens.
      void queryClient.invalidateQueries({ queryKey: USAGE_QUERY_KEY });
      if (conversationId) {
        convs.invalidateConversationMessages(conversationId);
      }
    },
    onSessionError: ({ error, isActiveSession }) => {
      const message = readErrorReason(error.message);
      if (isFreeLimitMessage(message)) {
        void queryClient.invalidateQueries({ queryKey: KEYS_QUERY_KEY });
      }
      if (isActiveSession) {
        setLastFailedPrompt({
          prompt: lastSubmittedPromptRef.current ?? '',
          errorMessage: message,
        });
      } else {
        toast.error(message);
      }
    },
  });
  const { chat, streamingConversationIds } = sessions;

  const isStreaming =
    chat.status === 'submitted' || chat.status === 'streaming';
  const { isAwayFromEnd, scrollToEnd } = useScrollDistance(
    bottomRef,
    chat.messages.length
  );
  useWorkspaceShortcuts({
    onTogglePalette: () => setIsPaletteOpen((open) => !open),
    onFocusComposer: () => {
      if (isLibraryOpen) setChatUrl(activeConversationIdRef.current, 'push');
      focusComposer();
    },
    onShowShortcuts: () => setSettingsSection(SETTINGS_SECTIONS.SHORTCUTS),
  });
  useFollowStream(bottomRef, isStreaming);

  const hasDeepgramKey = vault.isProviderReady(KEY_PROVIDERS.DEEPGRAM);
  const hasAnyLlmKey = Object.values(LLM_PROVIDERS).some((provider) =>
    vault.isProviderReady(provider)
  );

  // Removing a personal key can leave a model selected that needs one.
  // Default to NVIDIA Nemotron when available, falling back to Gemini Hydrogen
  // if the server only provides a Google demo key.
  const fallbackModelId = vault.isModelLocked(DEFAULT_CHAT_MODEL_ID)
    ? MODEL_IDS.GOOGLE_HYDROGEN
    : DEFAULT_CHAT_MODEL_ID;
  const modelId = vault.isModelLocked(selectedModelId)
    ? fallbackModelId
    : selectedModelId;
  const reasoningEffort = resolveSupportedReasoningEffort(
    getModelById(modelId),
    selectedReasoning
  );
  const activeModelProvider = getModelById(modelId).provider;
  const activeProviderStatus = vault.keys.find(
    (k) => k.provider === activeModelProvider
  );
  // NVIDIA free endpoints are not metered against the 50K starter token quota.
  const isUsingDemoModelKey = Boolean(
    activeModelProvider !== LLM_PROVIDERS.NVIDIA &&
      activeProviderStatus?.hasServerDemoKey &&
      !activeProviderStatus.hasUserKey &&
      !vault.sessionKeyFlags[activeModelProvider]
  );
  const readingKeyStatus = vault.keys.find((k) => k.provider === KEY_PROVIDERS.LLAMAPARSE);
  const isUsingDemoReadingKey = Boolean(
    readingKeyStatus?.hasServerDemoKey &&
      !readingKeyStatus.hasUserKey &&
      !vault.sessionKeyFlags[KEY_PROVIDERS.LLAMAPARSE]
  );
  const demoTokenQuota = vault.demoTokenQuota;
  const isDemoTokenExhausted = Boolean(
    isUsingDemoModelKey &&
      demoTokenQuota &&
      demoTokenQuota.used >= demoTokenQuota.limit
  );

  const isFirstTimeWorkspace =
    !docs.isLoading &&
    !convs.isLoading &&
    docs.documents.length === 0 &&
    convs.conversations.length === 0;
  const isWelcomeOpen =
    isManualWelcomeOpen || (!hasDismissedWelcome && isFirstTimeWorkspace);

  function handleDismissWelcome(openVaultAfter = false) {
    writeStoredFlag(getOnboardingStorageKey(user.id), true);
    setHasDismissedWelcome(true);
    setIsManualWelcomeOpen(false);
    if (openVaultAfter) {
      setSettingsSection(SETTINGS_SECTIONS.KEYS);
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

  const { latestUsage, chatCostUsd, chatFreeTokens } = useMemo(
    () => summarizeChatUsage(chat.messages),
    [chat.messages]
  );

  const overview = useMemo(
    () => summarizeChatOverview(chat.messages),
    [chat.messages]
  );

  const readyDocuments = useMemo(
    () => docs.documents.filter((d) => d.activeVersion !== null),
    [docs.documents]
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

  function handleToggleSidebar() {
    setIsSidebarOpen((open) => {
      writeStoredFlag(SIDEBAR_STORAGE_KEY, !open);
      return !open;
    });
  }

  function setOverviewOpen(next: boolean) {
    setIsOverviewOpen(next);
    writeStoredFlag(OVERVIEW_STORAGE_KEY, next);
  }

  // The Overview and the source panel share the space on the right: a passage
  // takes the space while it is open, and the Overview comes back after.
  function handleToggleOverview() {
    if (panel.isPanelOpen) {
      panel.close();
      setOverviewOpen(true);
      return;
    }
    setOverviewOpen(!isOverviewOpen);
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
        isSelected: scope.selectedDocIds.includes(d.id),
      })),
    [readyDocuments, scope.selectedDocIds]
  );

  function handleMentionDocument(docId: string) {
    scope.mentionDocument(docId);
  }

  /** Library: start a new chat limited to one document. */
  function handleAskAboutDocument(doc: Pick<DocumentItem, 'id'>) {
    resetToNewChat('push');
    scope.selectDocumentOnly(doc.id);
    window.setTimeout(focusComposer, 80);
  }

  /** Library / Diff: start a new chat pinned to one or more specific document versions. */
  function handleAskAboutVersions(
    versions: ScopedVersionRef[],
    suggestedPrompt?: string
  ) {
    resetToNewChat('push');
    scope.pinVersions(versions);
    if (suggestedPrompt) {
      updateInput(suggestedPrompt);
    }
    window.setTimeout(focusComposer, 80);
  }

  /** Library: start a new chat with the documents already ticked. */
  function handleAskSelectedDocuments() {
    resetToNewChat('push');
    window.setTimeout(focusComposer, 80);
  }

  /** Library: a suggested question always starts a new chat; it never joins the open one. */
  function handleAskSuggestion(question: string) {
    const freshDraft = resetToNewChat('push');
    handleSendPrompt(question, null, freshDraft);
  }

  /** A deleted document or version must not stay open in the source panel. */
  function handleSourceRemoved(documentId: string) {
    if (
      panel.target?.documentId === documentId ||
      panel.sources.some((c) => c.documentId === documentId)
    ) {
      panel.reset();
    }
  }

  function handleToggleSelectDocument(docId: string) {
    scope.toggleScopeItem(docId);
  }

  function handleVisionModeChange(next: VisionMode) {
    setVisionMode(next);
    writeStoredVisionMode(next);
  }

  function handleSendPrompt(
    promptText?: string,
    overrideConversationId?: string | null,
    targetSession?: Chat<GroundlyUIMessage>
  ) {
    const rawText = (promptText ?? input).trim();
    const pendingImages = promptText === undefined ? attachments.images : [];
    const pendingUrls =
      promptText === undefined ? attachments.referenceUrls : [];
    const text =
      rawText.length > 0
        ? rawText
        : pendingImages.length > 0
          ? 'Analyze the attached image(s).'
          : pendingUrls.length > 0
            ? 'Summarize the attached reference link(s).'
            : '';
    const session = targetSession ?? sessions.activeChat;
    const isTargetStreaming =
      session.status === 'submitted' || session.status === 'streaming';
    if (!text || isTargetStreaming || loadingConversationId !== null) return;

    if (!hasAnyLlmKey) {
      toast.error('Add an API key in the Key Vault before chatting.');
      setSettingsSection(SETTINGS_SECTIONS.KEYS);
      return;
    }

    if (isDemoTokenExhausted) {
      // The "Free limit reached" card above the question box explains and offers the key.
      toast.error('The free allowance is used up. Add your own key to continue.');
      return;
    }

    const effectiveConversationId =
      overrideConversationId !== undefined
        ? overrideConversationId
        : activeConversationId;

    const chatScope = scope.getChatPayload(docs.isLoading);

    lastSubmittedPromptRef.current = text;
    setLastFailedPrompt(null);
    updateInput('');
    if (pendingImages.length > 0) {
      attachments.clearImages();
    }
    if (pendingUrls.length > 0) {
      attachments.clearReferenceUrls();
    }
    const fileParts =
      pendingImages.length > 0
        ? pendingImages.map((img) => ({
            type: 'file' as const,
            mediaType: img.mediaType,
            filename: img.filename,
            url: img.dataUrl,
          }))
        : undefined;

    void session.sendMessage(
      fileParts ? { text, files: fileParts } : { text },
      {
        body: {
          conversationId: effectiveConversationId ?? undefined,
          modelId,
          reasoningEffort,
          documentIds: chatScope.documentIds,
          versionIds: chatScope.versionIds,
          images: pendingImages.length > 0 ? pendingImages : undefined,
          visionMode,
          referenceUrls: pendingUrls.length > 0 ? pendingUrls : undefined,
          enableWebSearch: attachments.isWebSearchEnabled,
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
    panel.reset();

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

  /** The question to send again: the stored one, else the last question in the chat. */
  function getRetryPrompt(): string {
    const stored = lastFailedPrompt?.prompt.trim() ?? '';
    if (stored) return stored;
    const lastMsg = chat.messages.at(-1);
    return lastMsg?.role === 'user' ? extractMessageView(lastMsg).text.trim() : '';
  }

  function handleRetryFailedPrompt() {
    const promptToRetry = getRetryPrompt();
    if (!lastFailedPrompt || isStreaming || !promptToRetry) return;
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

  function handleSelectConversation(convId: string) {
    setIsMobileSidebarOpen(false);
    if (convId === activeConversationId && chat.messages.length > 0) {
      // Coming back from the Library: show the chat that is already loaded.
      setChatUrl(convId, 'push');
      return;
    }
    void openConversation(convId, 'push');
  }

  /** Loads a saved chat (or reconnects to its live background stream) and its settings. */
  async function openConversation(
    convId: string,
    historyMode: 'push' | 'replace'
  ) {
    if (convId === pendingLoadIdRef.current) {
      return;
    }
    panel.reset();
    const { session, isLiveInMemory } = sessions.openOrReuseSession(convId);
    if (isLiveInMemory) {
      activeLoadRequestRef.current += 1;
      pendingLoadIdRef.current = null;
      setLoadingConversationId(null);
      setFailedConversationId(null);
      activeConversationIdRef.current = convId;
      setActiveConversationId(convId);
      setChatUrl(convId, historyMode);
      setLastFailedPrompt(null);
      return;
    }

    const requestId = ++activeLoadRequestRef.current;
    pendingLoadIdRef.current = convId;
    setFailedConversationId(null);
    const cachedPersisted = convs.getCachedConversationMessages(convId);
    if (cachedPersisted && cachedPersisted.length > 0) {
      // Stale-while-revalidate: render cached messages immediately with zero spinner.
      activeConversationIdRef.current = convId;
      setActiveConversationId(convId);
      setChatUrl(convId, historyMode);
      setLastFailedPrompt(null);
      session.messages = mapPersistedToUiMessages(cachedPersisted);
      setLoadingConversationId(null);
    } else if (!convs.hasFreshConversationCache(convId)) {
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
      session.messages = mapPersistedToUiMessages(persisted);

      if (settings && canUseModel) {
        setModelId(settings.modelId);
        setReasoningEffort(
          resolveSupportedReasoningEffort(
            getModelById(settings.modelId),
            settings.reasoning
          )
        );
      }
      scope.restoreFromConversation({
        documentIds:
          settings?.scopeDocumentIds ?? extractConversationDocumentIds(persisted),
        versions: settings?.scopeVersions ?? [],
      });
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

  function resetToNewChat(historyMode: 'push' | 'replace'): Chat<GroundlyUIMessage> {
    panel.reset();
    activeLoadRequestRef.current += 1;
    pendingLoadIdRef.current = null;
    activeConversationIdRef.current = null;
    setLoadingConversationId(null);
    setFailedConversationId(null);
    setActiveConversationId(null);
    setLastFailedPrompt(null);
    lastSubmittedPromptRef.current = null;
    const freshDraft = sessions.startDraftSession();
    setChatUrl(null, historyMode);
    return freshDraft;
  }

  function handleNewConversation() {
    resetToNewChat('push');
    setIsMobileSidebarOpen(false);
  }

  /** Shows whatever the address bar points at: first load, Back and Forward. */
  const syncWithUrl = useEffectEvent(() => {
    // The Library is not a chat: leave the open chat as it is.
    if (window.location.pathname === LIBRARY_PATH) {
      return;
    }
    const urlId = readChatIdFromUrl();
    if (urlId === activeConversationIdRef.current && !failedConversationId) {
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
    panel.reset();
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
    sessions.stopAndRemoveSession(convId);
    await convs.deleteConversationMutation.mutateAsync(convId);
    if (activeConversationId === convId) {
      resetToNewChat('replace');
    }
    toast.success('Conversation permanently deleted.');
  }

  const attachedImageNames = useMemo(() => {
    const names = new Set<string>();
    for (const msg of chat.messages) {
      for (const img of extractMessageView(msg).attachedImages) {
        names.add(img.filename);
      }
    }
    for (const img of attachments.images) {
      names.add(img.filename);
    }
    return Array.from(names);
  }, [chat.messages, attachments.images]);

  const latestAnswer = getLatestAnswerContext(chat.messages);
  const isOverviewShown =
    isOverviewOpen && panel.isDocked && !panel.isPanelOpen && !isLibraryOpen;
  const overviewInset = isOverviewShown ? OVERVIEW_WIDTH + OVERVIEW_GAP : 0;
  const chatTitle =
    convs.conversations.find((c) => c.id === activeConversationId)?.title ??
    'New chat';

  function openSettingsFromSidebar(section: SettingsSection) {
    setIsMobileSidebarOpen(false);
    setSettingsSection(section);
  }

  const sidebarProps = {
    conversations: convs.conversations,
    activeConversationId,
    loadingConversationId,
    streamingConversationIds,
    isLibraryOpen,
    onSelectConversation: handleSelectConversation,
    onNewConversation: handleNewConversation,
    onDeleteConversation: handleDeleteConversation,
    onNavigate: () => setIsMobileSidebarOpen(false),
    allowance: isUsingDemoModelKey ? demoTokenQuota : null,
    onOpenKeys: () => openSettingsFromSidebar(SETTINGS_SECTIONS.KEYS),
    onOpenUsage: () => openSettingsFromSidebar(SETTINGS_SECTIONS.USAGE),
    onOpenAppearance: () => openSettingsFromSidebar(SETTINGS_SECTIONS.APPEARANCE),
    user,
    onOpenGuide: () => {
      setIsMobileSidebarOpen(false);
      setIsManualWelcomeOpen(true);
    },
    onOpenShortcuts: () => openSettingsFromSidebar(SETTINGS_SECTIONS.SHORTCUTS),
    onLogout: () => void onLogout(),
    onOpenSearch: () => {
      setIsMobileSidebarOpen(false);
      setIsPaletteOpen(true);
    },
    documentCount: docs.isLoading ? null : docs.documents.length,
  };

  return (
    <div data-workspace className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      {/* Phones and tablets: the sidebar lives in a sheet */}
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border/70 px-2 lg:hidden">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => setIsMobileSidebarOpen(true)}
          className="size-11"
          aria-label="Open chats and account"
        >
          <Menu className="size-5" />
        </Button>
        <span className="truncate text-sm font-semibold tracking-tight">
          Groundly
        </span>
      </header>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          id="workspace-sidebar"
          className={cn(
            'hidden min-h-0 w-[268px] shrink-0',
            isSidebarOpen && 'lg:block'
          )}
        >
          <WorkspaceSidebar {...sidebarProps} onCollapse={handleToggleSidebar} />
        </div>

        <Sheet
          open={isMobileSidebarOpen}
          onOpenChange={setIsMobileSidebarOpen}
        >
          <SheetContent side="left" showCloseButton={false} className="w-80 p-0">
            <SheetTitle className="sr-only">Chats and account</SheetTitle>
            <WorkspaceSidebar
              {...sidebarProps}
              onCloseMobile={() => setIsMobileSidebarOpen(false)}
              onOpenSettings={() => openSettingsFromSidebar(SETTINGS_SECTIONS.HOME)}
            />
          </SheetContent>
        </Sheet>

        {/* Chat Canvas */}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {!vault.isLoading && !hasAnyLlmKey && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-warn/30 bg-warn-soft px-4 py-2 text-xs">
              <div className="flex min-w-0 items-center gap-2 font-prose text-warn">
                <ShieldAlert aria-hidden="true" className="size-4 shrink-0" />
                <span>No API key is active yet. Add a Google Gemini, OpenAI or Anthropic key to start.</span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setSettingsSection(SETTINGS_SECTIONS.KEYS)}
                className="h-11 shrink-0 text-xs sm:h-7"
              >
                Add API key
              </Button>
            </div>
          )}

          {/* The chat stays mounted behind the Library, so a running answer keeps going. */}
          <div
            hidden={isLibraryOpen}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <ChatToolbar
              title={chatTitle}
              isPanelDocked={panel.isDocked}
              isPanelOpen={panel.isPanelOpen}
              onTogglePanel={panel.toggle}
              toggleRef={panel.toggleRef}
              readyDocuments={readyDocuments}
              selectedDocumentIds={scope.selectedDocIds}
              onToggleDocument={handleToggleSelectDocument}
              onSelectAllDocuments={scope.selectAllDocuments}
              onClearDocuments={scope.clearAll}
              isSidebarOpen={isSidebarOpen}
              onToggleSidebar={handleToggleSidebar}
              isOverviewOpen={isOverviewShown}
              onToggleOverview={handleToggleOverview}
            />
            <div className="relative flex min-h-0 flex-1 flex-col">
            <div className="relative flex min-h-0 flex-1 flex-col">
              <ScrollArea className="min-h-0 flex-1">
                {/* The page scrolls at full width; only its text makes room for the Overview. */}
                <div style={{ paddingRight: overviewInset }}>
                <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6">
                  <ChatThread
                    messages={chat.messages}
                    isStreaming={isStreaming}
                    isRewindPending={convs.rewindMutation.isPending}
                    isLoadingConversation={loadingConversationId !== null}
                    hasLoadFailed={failedConversationId !== null}
                    onRetryLoad={() =>
                      failedConversationId &&
                      void openConversation(failedConversationId, 'replace')
                    }
                    onNewChat={handleNewConversation}
                    userName={user.name}
                    documents={docs.documents}
                    readyDocuments={readyDocuments}
                    selectedDocumentIds={scope.selectedDocIds}
                    onToggleDocument={handleToggleSelectDocument}
                    onAsk={(q) => handleSendPrompt(q)}
                    isFreeKeyReady={isUsingDemoModelKey && !isDemoTokenExhausted}
                    onSelectCitation={handleSelectCitation}
                    onRegenerate={(i) => void handleRegenerateMessage(i)}
                    onRestoreCheckpoint={(targetId, uiId) =>
                      void handleRestoreCheckpoint(targetId, uiId)
                    }
                    endRef={bottomRef}
                  />
                </div>
                </div>
              </ScrollArea>
              {isAwayFromEnd && chat.messages.length > 0 && (
                <button
                  type="button"
                  onClick={scrollToEnd}
                  style={{ left: `calc((100% - ${overviewInset}px) / 2)` }}
                  className="animate-groundly-fade absolute bottom-3 z-10 inline-flex h-11 -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-background/95 px-4 text-xs text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 sm:h-8 sm:px-3"
                >
                  <ArrowDown aria-hidden="true" className="size-3.5" />
                  {isStreaming ? 'Follow the answer' : 'Latest'}
                </button>
              )}
            </div>

            <div className="shrink-0" style={{ paddingRight: overviewInset }}>
              <div className="mx-auto max-w-[calc(48rem+2rem)] space-y-2 px-3 pt-1 pb-3 sm:px-4">
                <ComposerNotices
                  isFreeLimitReached={isDemoTokenExhausted}
                  freeAllowance={isUsingDemoModelKey ? demoTokenQuota : null}
                  failedTurn={isStreaming ? null : lastFailedPrompt}
                  isOnSharedKey={isUsingDemoModelKey}
                  canRetry={getRetryPrompt() !== ''}
                  onAddKey={() => setSettingsSection(SETTINGS_SECTIONS.KEYS)}
                  onRetry={handleRetryFailedPrompt}
                  onDismiss={() => setLastFailedPrompt(null)}
                />
                <div id="groundly-composer">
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
                    onOpenVault={() => setSettingsSection(SETTINGS_SECTIONS.KEYS)}
                    scopedDocumentTitles={scope.scopedChips}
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
                    chatCostUsd={chatCostUsd}
                    chatFreeTokens={isUsingDemoModelKey ? chatFreeTokens : null}
                    attachedImages={attachments.images}
                    onAddImageFiles={(files) => void attachments.addImageFiles(files)}
                    onRemoveImage={attachments.removeImage}
                    referenceUrls={attachments.referenceUrls}
                    onAddReferenceUrl={attachments.addReferenceUrl}
                    onRemoveReferenceUrl={attachments.removeReferenceUrl}
                    isWebSearchEnabled={attachments.isWebSearchEnabled}
                    onToggleWebSearch={attachments.toggleWebSearch}
                    onUploadDocumentFile={(file) => void chatUpload.uploadFiles([file])}
                    isUploadingDocument={chatUpload.isUploading}
                    visionMode={visionMode}
                  />
                </div>
                <p className="mt-2 text-center text-[12.5px] text-faint">
                  Answers use only your documents. Check the source on anything that matters.
                </p>
              </div>
            </div>
            {isOverviewShown && (
              <OverviewCard
                width={OVERVIEW_WIDTH}
                overview={overview}
                documents={docs.documents}
                selectedDocumentIds={scope.selectedDocIds}
                attachedImageNames={attachedImageNames}
                latest={latestAnswer}
                chatCostUsd={chatCostUsd}
                onShowSources={panel.toggle}
                onSelectCitation={handleSelectCitation}
                onOpenDocument={handleOpenDocument}
                onOpenLibrary={() => router.push(LIBRARY_PATH)}
                onOpenUsage={() => setSettingsSection(SETTINGS_SECTIONS.USAGE)}
                onOpenShortcuts={() => setSettingsSection(SETTINGS_SECTIONS.SHORTCUTS)}
              />
            )}
            </div>
          </div>

          {isLibraryOpen && (
            <DocumentLibrary
              onAskAboutDocument={handleAskAboutDocument}
              onAskAboutVersions={handleAskAboutVersions}
              onAskSuggestion={handleAskSuggestion}
              onOpenDocument={handleOpenDocument}
              onDocumentDeleted={(id) => {
                scope.pruneDeletedDocument(id);
                handleSourceRemoved(id);
              }}
              onVersionDeleted={(id) => {
                scope.pruneDeletedVersion(id);
                handleSourceRemoved(id);
              }}
              selectedDocumentIds={scope.selectedDocIds}
              onToggleDocument={handleToggleSelectDocument}
              onClearDocuments={scope.clearAll}
              onAskSelected={handleAskSelectedDocuments}
            />
          )}
        </main>

        {panel.isPanelOpen && panel.dockedWidth !== null && (
          <ViewerPanel
            width={panel.dockedWidth}
            target={panel.target}
            sources={panel.sources}
            sourceIndex={panel.sourceIndex}
            latest={latestAnswer}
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

      <CommandPalette
        isOpen={isPaletteOpen}
        onOpenChange={setIsPaletteOpen}
        conversations={convs.conversations}
        documents={docs.documents}
        onNewChat={handleNewConversation}
        onOpenLibrary={() => router.push(LIBRARY_PATH)}
        onOpenKeys={() => setSettingsSection(SETTINGS_SECTIONS.KEYS)}
        onOpenUsage={() => setSettingsSection(SETTINGS_SECTIONS.USAGE)}
        onOpenAppearance={() => setSettingsSection(SETTINGS_SECTIONS.APPEARANCE)}
        onSelectConversation={handleSelectConversation}
        onOpenDocument={handleOpenDocument}
      />

      <SettingsDialog
        section={settingsSection}
        onSectionChange={setSettingsSection}
        user={user}
        allowance={isUsingDemoModelKey ? demoTokenQuota : null}
        onOpenGuide={() => setIsManualWelcomeOpen(true)}
        onLogout={() => void onLogout()}
        panels={{
          [SETTINGS_SECTIONS.KEYS]: (
            <KeyVaultPanel
              keys={vault.keys}
              sessionKeyFlags={vault.sessionKeyFlags}
              onSaveEncrypted={(inputData) =>
                vault.saveKeyMutation.mutateAsync(inputData)
              }
              onSaveSessionOnly={vault.saveSessionKey}
              onDeleteKey={(provider) =>
                vault.deleteKeyMutation.mutateAsync(provider)
              }
              onDeleteSessionKey={vault.removeSessionKey}
              onTestKey={(params) => vault.testKeyMutation.mutateAsync(params)}
              isBusy={
                vault.saveKeyMutation.isPending ||
                vault.deleteKeyMutation.isPending
              }
            />
          ),
          [SETTINGS_SECTIONS.VISION]: (
            <VisionSettingsPanel
              mode={visionMode}
              onChange={handleVisionModeChange}
            />
          ),
          [SETTINGS_SECTIONS.ACCESS]: <AccessKeysPanel documents={docs.documents} />,
          [SETTINGS_SECTIONS.USAGE]: (
            <UsagePanel
              allowance={isUsingDemoModelKey ? demoTokenQuota : null}
              readingAllowance={isUsingDemoReadingKey ? vault.demoLlamaParseQuota : null}
            />
          ),
          [SETTINGS_SECTIONS.APPEARANCE]: <AppearancePanel />,
          [SETTINGS_SECTIONS.SHORTCUTS]: <KeyboardShortcutsPanel />,
          [SETTINGS_SECTIONS.ACCOUNT]: (
            <AccountPanel
              email={user.email}
              onLogout={() => void onLogout()}
              onDeleteAccount={async () => {
                await onDeleteAccount();
                toast.success('Account and all data permanently wiped.');
              }}
            />
          ),
        }}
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
