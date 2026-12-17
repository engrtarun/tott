"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
  ArrowLeft,
  Braces,
  Check,
  Cloud,
  Eye,
  EyeOff,
  FileText,
  HardDrive,
  Info,
  Loader2,
  Lock,
  Menu,
  X,
} from "lucide-react";
import {
  COMPACT_AT_TOKENS,
  CONTEXT_WINDOW_TOKENS,
  type AssistantChat,
  type AssistantChatMessage,
  type AssistantChatMeta,
  type AssistantContextSnapshot,
  type AssistantProposal,
  type AssistantTurnResponse,
  type ProviderAttempt,
} from "@/lib/admin-assistant/types";
import { estimateCompactedHistoryTokens } from "@/lib/admin-assistant/compact-rules";
import { buildTimelineItems } from "@/lib/admin-assistant/timeline";
import ChatSidebar, {
  type DownloadFormat,
  type SidebarChat,
  type SidebarSync,
} from "@/components/admin/assistant/ChatSidebar";
import BrandMark from "@/components/admin/assistant/BrandMark";
import ContextRail, { type ContextUsage } from "@/components/admin/assistant/ContextRail";
import SourcesPanel from "@/components/admin/assistant/SourcesPanel";
import ConversationTimeline from "@/components/admin/assistant/ConversationTimeline";
import MessageList from "@/components/admin/assistant/MessageList";
import Composer from "@/components/admin/assistant/Composer";
import ImageLightbox, { type LightboxImage } from "@/components/admin/assistant/ImageLightbox";
import {
  MAX_LOCAL_ATTACHMENTS,
  prepareImageAttachment,
  type LocalAttachment,
} from "@/components/admin/assistant/client-image";
import {
  ACTIVE_KEY,
  BRAND,
  CHATS_KEY,
  ICON_BTN,
  MAX_CHATS,
  PROJECTS,
  PROVIDER_KEY,
  REPORTS_KEY,
  WEB_KEY,
  chatForTransfer,
  chatToMarkdown,
  chatToText,
  deriveTitle,
  downloadText,
  loadInitialActiveId,
  loadInitialChats,
  loadInitialProvider,
  loadInitialReports,
  loadInitialWeb,
  newId,
  type LastTurnInfo,
  type ToastItem,
  type ToastTone,
} from "@/components/admin/assistant/page-helpers";

export default function AdminAssistantPage() {
  const reduceMotion = useReducedMotion();

  // Auth
  const [auth, setAuth] = useState<"checking" | "in" | "out">("checking");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);

  // Context
  const [context, setContext] = useState<AssistantContextSnapshot | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [lastTurn, setLastTurn] = useState<LastTurnInfo | null>(null);

  // Chats (localStorage hydrated; page renders the auth screen first so SSR/CSR match)
  const [chats, setChats] = useState<AssistantChat[]>(loadInitialChats);
  const [metas, setMetas] = useState<AssistantChatMeta[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(loadInitialActiveId);
  const [sync, setSync] = useState<SidebarSync>({ mode: "checking" });
  const [metasLoading, setMetasLoading] = useState(false);
  const [failedLoadIds, setFailedLoadIds] = useState<string[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [reports, setReports] = useState<Record<string, string>>(loadInitialReports);

  // Composer / turn
  const [provider, setProvider] = useState(loadInitialProvider);
  const [allowWebSearch, setAllowWebSearch] = useState(loadInitialWeb);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [statusIndex, setStatusIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [lastError, setLastError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<LocalAttachment[]>([]);
  const [attaching, setAttaching] = useState(false);

  // Layout / overlays
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorMode, setInspectorMode] = useState<"context" | "sources">("context");
  const [activeSourcesMessageId, setActiveSourcesMessageId] = useState<string | null>(null);
  const [activeSourceIndex, setActiveSourceIndex] = useState<number | null>(null);
  const [lightbox, setLightbox] = useState<LightboxImage | null>(null);
  const [toast, setToast] = useState<ToastItem | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const saveTimersRef = useRef<Map<string, number>>(new Map());
  const savingRef = useRef<Set<string>>(new Set());
  const dirtyRef = useRef<Set<string>>(new Set());
  const pendingRef = useRef<Set<string>>(new Set());
  const saveFnRef = useRef<(chatId: string) => Promise<void>>(async () => {});
  const activeIdRef = useRef<string | null>(activeId);
  const chatsRef = useRef(chats);
  const metasRef = useRef(metas);
  const syncRef = useRef(sync);
  const attachmentsRef = useRef(attachments);

  const activeChat = useMemo(
    () => chats.find((chat) => chat.id === activeId) ?? null,
    [chats, activeId],
  );
  const messages = useMemo(() => activeChat?.messages ?? [], [activeChat]);
  const timelineItems = useMemo(() => buildTimelineItems(messages), [messages]);
  const sourcesMessage = useMemo(() => {
    if (activeSourcesMessageId) {
      const found = messages.find(
        (message) => message.id === activeSourcesMessageId && message.sources?.length,
      );
      if (found) return found;
    }
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.role === "assistant" && message.sources && message.sources.length > 0) {
        return message;
      }
    }
    return null;
  }, [messages, activeSourcesMessageId]);
  const activeSources = sourcesMessage?.sources ?? [];
  const chatLoading = Boolean(
    sync.mode === "github" &&
      activeId &&
      !activeChat &&
      metas?.some((meta) => meta.id === activeId) &&
      !failedLoadIds.includes(activeId),
  );

  const openRouterReady = Boolean(context?.providers.openrouter.configured);
  const qwenChatReady = Boolean(context?.providers.qwen.configured && context.providers.qwen.chatEnabled);
  const geminiReady = Boolean(context?.providers.gemini.configured);
  const readyProviderId: "groq" | "openrouter" | "qwen" | "gemini" | null = context
    ? context.providers.groq.configured
      ? "groq"
      : openRouterReady
        ? "openrouter"
        : qwenChatReady
          ? "qwen"
          : geminiReady
            ? "gemini"
            : null
    : null;
  const providerLabels: Record<string, string> = {
    auto: "Auto",
    groq: "Groq",
    openrouter: "OpenRouter",
    qwen: "Qwen",
    gemini: "Gemini",
  };
  const providerReadyFor = (id: string): boolean => {
    if (id === "auto") return readyProviderId !== null;
    if (id === "groq") return Boolean(context?.providers.groq.configured);
    if (id === "openrouter") return openRouterReady;
    if (id === "qwen") return qwenChatReady;
    if (id === "gemini") return geminiReady;
    return false;
  };
  const providerBlocked = provider !== "auto" && context !== null && !providerReadyFor(provider);
  const noProviderReady = context !== null && readyProviderId === null;
  const providerPillText = context
    ? provider === "auto"
      ? readyProviderId
        ? `Auto · ${providerLabels[readyProviderId]}`
        : "No provider configured"
      : `${providerLabels[provider] ?? provider} · ${providerReadyFor(provider) ? "ready" : "not set"}`
    : "Checking provider…";
  const providerPillOk = Boolean(context && readyProviderId);

  const sidebarItems = useMemo<SidebarChat[]>(() => {
    const map = new Map<string, SidebarChat>();
    if (sync.mode === "github" && metas) {
      for (const meta of metas) {
        const cached = chats.find((chat) => chat.id === meta.id);
        const project = meta.project ?? cached?.project;
        map.set(meta.id, {
          id: meta.id,
          title: meta.title,
          updatedAt: cached?.updatedAt ?? meta.updatedAt,
          messageCount: cached ? cached.messages.length : meta.messageCount,
          pinned: meta.pinned,
          archived: meta.archived,
          summaryPreview: meta.summaryPreview ?? cached?.summary,
          ...(project ? { project } : {}),
        });
      }
    }
    for (const chat of chats) {
      if (map.has(chat.id)) continue;
      map.set(chat.id, {
        id: chat.id,
        title: chat.title,
        updatedAt: chat.updatedAt,
        messageCount: chat.messages.length,
        pinned: chat.pinned,
        archived: chat.archived,
        summaryPreview: chat.summary,
        ...(chat.project ? { project: chat.project } : {}),
      });
    }
    return Array.from(map.values());
  }, [chats, metas, sync.mode]);

  const syncForSidebar = useMemo<SidebarSync>(
    () => ({
      mode: sync.mode,
      repo: sync.repo,
      path: sync.path,
      branch: sync.branch,
      reason: sync.reason,
      publicWarning: sync.publicWarning,
      pending: pendingCount,
    }),
    [sync, pendingCount],
  );

  const activeBudgetId = (
    provider === "auto" ? (readyProviderId ?? "groq") : provider
  ) as "groq" | "openrouter" | "qwen" | "gemini";
  const activeBudget = context?.limits.providerBudgets[activeBudgetId];

  const usage = useMemo<ContextUsage>(() => {
    const nonError = messages.filter((message) => !message.error);
    const covered = Math.max(0, Math.min(activeChat?.summaryCoveredCount ?? 0, nonError.length));
    const tokens = estimateCompactedHistoryTokens(activeChat?.summary, nonError.slice(covered));
    return {
      tokens: Math.round(tokens),
      compactAt: activeBudget?.compactAtTokens ?? COMPACT_AT_TOKENS,
      windowTokens: activeBudget?.contextWindowTokens ?? CONTEXT_WINDOW_TOKENS,
      messages: messages.length,
      covered,
      summaryChars: (activeChat?.summary ?? "").length,
      lastTurn,
    };
  }, [
    activeChat?.summary,
    activeChat?.summaryCoveredCount,
    activeBudget?.compactAtTokens,
    activeBudget?.contextWindowTokens,
    lastTurn,
    messages,
  ]);

  const showToast = useCallback((text: string, tone: ToastTone = "info") => {
    setToast({ id: Date.now() + Math.random(), text: text.slice(0, 260), tone });
  }, []);

  const closeLightbox = useCallback(() => setLightbox(null), []);

  const loadContext = useCallback(async () => {
    setContextLoading(true);
    try {
      const response = await fetch("/api/admin/assistant", { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as { context?: AssistantContextSnapshot };
      if (data.context) {
        const nextContext = data.context;
        setContext(nextContext);
        setProvider((current) => {
          if (current === "openrouter" && !nextContext.providers.openrouter.configured) return "auto";
          if (
            current === "qwen" &&
            !(nextContext.providers.qwen.configured && nextContext.providers.qwen.chatEnabled)
          ) {
            return "auto";
          }
          if (current === "gemini" && !nextContext.providers.gemini.configured) return "auto";
          return current;
        });
      }
    } catch {
      // Inspector keeps its skeleton; chat still works.
    } finally {
      setContextLoading(false);
    }
  }, []);

  const refreshChats = useCallback(async (initial = false) => {
    setMetasLoading(true);
    try {
      const response = await fetch("/api/admin/assistant/chats?includeArchived=1", {
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`Chat list failed (${response.status})`);
      const data = (await response.json()) as {
        storage?: string;
        chats?: AssistantChatMeta[];
        repo?: string;
        path?: string;
        branch?: string;
        reason?: string;
        publicWarning?: boolean;
      };
      if (data.storage === "github") {
        const list = Array.isArray(data.chats) ? data.chats : [];
        setSync({
          mode: "github",
          repo: data.repo,
          path: data.path,
          branch: data.branch,
          publicWarning: data.publicWarning,
        });
        setMetas(list);
        if (initial) {
          const stored = activeIdRef.current;
          const candidate =
            stored && list.some((meta) => meta.id === stored)
              ? stored
              : (list.find((meta) => !meta.archived)?.id ?? null);
          setActiveId(candidate);
        }
      } else {
        setSync({
          mode: "local",
          repo: data.repo,
          path: data.path,
          reason: data.reason ?? "GitHub chat storage is not configured; chats stay in this browser.",
          publicWarning: data.publicWarning,
        });
        setMetas(null);
      }
    } catch {
      setSync({ mode: "local", reason: "Could not reach chat sync — chats stay in this browser." });
      setMetas(null);
    } finally {
      setMetasLoading(false);
    }
  }, []);

  function refreshPendingCount() {
    setPendingCount(pendingRef.current.size);
  }

  function scheduleSave(chatId: string, delay = 900) {
    if (syncRef.current.mode !== "github") return;
    const existing = saveTimersRef.current.get(chatId);
    if (existing) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      saveTimersRef.current.delete(chatId);
      void saveFnRef.current(chatId);
    }, delay);
    saveTimersRef.current.set(chatId, timer);
  }

  async function saveChatToServer(chatId: string): Promise<void> {
    if (syncRef.current.mode !== "github") return;
    const chat = chatsRef.current.find((entry) => entry.id === chatId);
    if (!chat) return;
    if (savingRef.current.has(chatId)) {
      dirtyRef.current.add(chatId);
      return;
    }
    savingRef.current.add(chatId);
    dirtyRef.current.delete(chatId);
    try {
      const response = await fetch("/api/admin/assistant/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat: chatForTransfer(chat) }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        saved?: boolean;
        chat?: AssistantChatMeta;
        meta?: AssistantChatMeta;
        reason?: string;
        error?: { message?: string };
      };
      if (!response.ok) {
        throw new Error(data.error?.message ?? `Save failed (${response.status})`);
      }
      if (!data.saved) {
        pendingRef.current.delete(chatId);
        refreshPendingCount();
        if (data.reason) setLastError(`Chat kept locally: ${data.reason}`);
        return;
      }
      const meta = data.chat ?? data.meta;
      if (meta) {
        setMetas((prev) => {
          if (!prev) return prev;
          return prev.some((entry) => entry.id === meta.id)
            ? prev.map((entry) => (entry.id === meta.id ? meta : entry))
            : [meta, ...prev];
        });
        setChats((prev) =>
          prev.map((entry) =>
            entry.id === chatId && meta.updatedAt > entry.updatedAt
              ? { ...entry, updatedAt: meta.updatedAt }
              : entry,
          ),
        );
      }
      pendingRef.current.delete(chatId);
      refreshPendingCount();
    } catch (error) {
      pendingRef.current.add(chatId);
      refreshPendingCount();
      setLastError(
        `Chat sync failed — saved in this browser and will retry. (${(error as Error).message.slice(0, 100)})`,
      );
    } finally {
      savingRef.current.delete(chatId);
      if (dirtyRef.current.has(chatId)) {
        dirtyRef.current.delete(chatId);
        scheduleSave(chatId, 500);
      }
    }
  }
  // Keep latest state visible to timers / async callbacks without re-subscribing.
  useEffect(() => {
    activeIdRef.current = activeId;
    chatsRef.current = chats;
    metasRef.current = metas;
    syncRef.current = sync;
    attachmentsRef.current = attachments;
    saveFnRef.current = saveChatToServer;
  });

  async function compactChat(chat: AssistantChat) {
    if (compacting || sending) return;
    const history = chat.messages
      .filter((message) => !message.error)
      .map((message) => ({ id: message.id, role: message.role, text: message.text, at: message.at }));
    if (history.length <= 6) {
      showToast("Nothing to compact yet — at least 7 messages are needed.", "info");
      return;
    }
    setCompacting(true);
    try {
      const response = await fetch("/api/admin/assistant/compact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          history,
          ...(chat.summary ? { summary: chat.summary } : {}),
          summaryCoveredCount: chat.summaryCoveredCount ?? 0,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        summary?: string;
        coveredCount?: number;
        compactedMessages?: number;
        degraded?: boolean;
        error?: { message?: string } | string;
      };
      if (!response.ok) {
        const message =
          typeof data.error === "string"
            ? data.error
            : (data.error?.message ?? `Compact failed (${response.status})`);
        showToast(message, "error");
        return;
      }
      const compactedCount = data.compactedMessages ?? 0;
      if (compactedCount === 0) {
        showToast("Already compact — nothing new to summarize.", "info");
        return;
      }
      const nextSummary = data.summary ?? chat.summary ?? "";
      const coveredCount = data.coveredCount ?? chat.summaryCoveredCount ?? 0;
      setChats((prev) =>
        prev.map((entry) =>
          entry.id === chat.id
            ? {
                ...entry,
                updatedAt: new Date().toISOString(),
                summary: nextSummary,
                summaryCoveredCount: coveredCount,
              }
            : entry,
        ),
      );
      showToast(
        `Compacted ${compactedCount} message${compactedCount === 1 ? "" : "s"}${
          data.degraded ? " (heuristic fallback)" : ""
        }`,
        data.degraded ? "info" : "ok",
      );
      scheduleSave(chat.id);
    } catch {
      showToast("Network error while compacting the chat.", "error");
    } finally {
      setCompacting(false);
    }
  }

  async function sendMessage(override?: string, regenerateTarget?: AssistantChatMessage) {
    if (sending || attaching) return;
    const regenerating = Boolean(regenerateTarget);
    const nowIso = new Date().toISOString();
    let text = (override ?? input).trim();
    let localAttachments: LocalAttachment[] = attachments;
    let userMessage: AssistantChatMessage;
    let baseMessages: AssistantChatMessage[] | null = null;
    let regenHistory: AssistantChatMessage[] = [];

    if (regenerateTarget) {
      const currentChat = activeChat;
      if (!currentChat) return;
      const targetIndex = currentChat.messages.findIndex(
        (message) => message.id === regenerateTarget.id,
      );
      if (targetIndex < 0) return;
      let userIndex = -1;
      for (let index = targetIndex - 1; index >= 0; index -= 1) {
        if (currentChat.messages[index].role === "user") {
          userIndex = index;
          break;
        }
      }
      if (userIndex < 0) {
        showToast("No earlier prompt to regenerate from.", "info");
        return;
      }
      const priorUser = currentChat.messages[userIndex];
      text = priorUser.text.trim();
      if (!text) {
        showToast("No prompt text to regenerate from.", "info");
        return;
      }
      userMessage = priorUser;
      localAttachments = (priorUser.attachments ?? []).filter(
        (attachment): attachment is LocalAttachment =>
          typeof attachment.dataUrl === "string" && attachment.dataUrl.startsWith("data:image/"),
      );
      baseMessages = currentChat.messages.slice(0, targetIndex);
      regenHistory = currentChat.messages.slice(0, userIndex);
    } else {
      if (!text) return;
      if (text === "/compact") {
        setInput("");
        if (activeChat) await compactChat(activeChat);
        else showToast("Open a chat with at least 7 messages to compact.", "info");
        return;
      }
      userMessage = {
        id: newId("msg"),
        role: "user",
        text,
        at: nowIso,
        ...(localAttachments.length ? { attachments: localAttachments } : {}),
      };
    }

    setLastError(null);
    let chatId = activeId;
    let chatSnapshot: AssistantChat | null = activeChat;

    if (!regenerating && !chatId) {
      const fresh: AssistantChat = {
        id: newId("chat"),
        title: deriveTitle(text),
        createdAt: nowIso,
        updatedAt: nowIso,
        messages: [],
      };
      chatId = fresh.id;
      chatSnapshot = fresh;
      setChats((prev) => [fresh, ...prev]);
      setActiveId(fresh.id);
    }
    if (!chatId || !chatSnapshot) {
      showToast("That chat is still loading — try again in a moment.", "info");
      return;
    }
    const targetChatId: string = chatId;
    const snapshot: AssistantChat = chatSnapshot;

    const historySource = regenerating ? regenHistory : snapshot.messages;
    const historyPayload = historySource
      .filter((message) => !message.error)
      .map((message) => ({
        id: message.id,
        role: message.role,
        text: message.text,
        at: message.at,
      }));

    if (regenerating) {
      const base = baseMessages ?? snapshot.messages;
      setChats((prev) =>
        prev.map((chat) =>
          chat.id === targetChatId ? { ...chat, updatedAt: nowIso, messages: base } : chat,
        ),
      );
    } else {
      setChats((prev) =>
        prev.map((chat) =>
          chat.id === targetChatId
            ? { ...chat, updatedAt: nowIso, messages: [...chat.messages, userMessage] }
            : chat,
        ),
      );
      setInput("");
      setAttachments([]);
    }
    setSending(true);
    setStatusIndex(0);
    setElapsed(0);

    const body: Record<string, unknown> = {
      chatId: targetChatId,
      message: text,
      history: historyPayload,
      provider,
      allowWebSearch,
    };
    if (snapshot.summary) {
      body.summary = snapshot.summary;
      body.summaryCoveredCount = snapshot.summaryCoveredCount ?? 0;
    }
    if (localAttachments.length > 0) {
      body.attachments = localAttachments.map((attachment) => ({
        id: attachment.id,
        name: attachment.name,
        dataUrl: attachment.dataUrl,
        width: attachment.width,
        height: attachment.height,
      }));
    }

    const appendAssistant = (message: AssistantChatMessage) => {
      setChats((prev) =>
        prev.map((chat) =>
          chat.id === targetChatId
            ? { ...chat, updatedAt: new Date().toISOString(), messages: [...chat.messages, message] }
            : chat,
        ),
      );
    };

    try {
      const response = await fetch("/api/admin/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => ({}))) as
        | AssistantTurnResponse
        | {
            error?: {
              code?: string;
              message?: string;
              attempts?: ProviderAttempt[];
              traces?: AssistantChatMessage["traces"];
            };
          };

      if (!response.ok) {
        const failure = (data as { error?: { message?: string; attempts?: ProviderAttempt[]; traces?: AssistantChatMessage["traces"] } }).error;
        const messageText = failure?.message ?? `Request failed (${response.status})`;
        setLastError(messageText);
        appendAssistant({
          id: newId("msg"),
          role: "assistant",
          text: messageText,
          at: new Date().toISOString(),
          error: "provider",
          ...(failure?.traces ? { traces: failure.traces } : {}),
          ...(failure?.attempts ? { attempts: failure.attempts } : {}),
        });
        scheduleSave(targetChatId);
        return;
      }

      const reply = data as AssistantTurnResponse;
      const now = new Date().toISOString();
      const attachmentMeta = new Map((reply.attachments ?? []).map((entry) => [entry.id, entry]));
      const assistantMessage: AssistantChatMessage = {
        id: newId("msg"),
        role: "assistant",
        text: reply.reply,
        at: now,
        ...(reply.traces?.length ? { traces: reply.traces } : {}),
        ...(reply.proposals?.length ? { proposals: reply.proposals } : {}),
        ...(reply.sources?.length ? { sources: reply.sources } : {}),
        provider: reply.provider,
        model: reply.model,
        ...(reply.attempts?.length ? { attempts: reply.attempts } : {}),
        ...(reply.context?.estimatedTokens !== undefined
          ? { usage: { estimatedTokens: reply.context.estimatedTokens } }
          : {}),
      };
      const autoSummary = reply.summary ?? null;

      setChats((prev) =>
        prev.map((chat) => {
          if (chat.id !== targetChatId) return chat;
          const withDescriptions = chat.messages.map((message) => {
            if (message.id !== userMessage.id || !message.attachments?.length) return message;
            return {
              ...message,
              attachments: message.attachments.map((attachment) => {
                const meta = attachmentMeta.get(attachment.id);
                return meta?.description
                  ? {
                      ...attachment,
                      description: meta.description,
                      ...(meta.extractedText ? { extractedText: meta.extractedText } : {}),
                    }
                  : attachment;
              }),
            };
          });
          const isFirstTurn =
            withDescriptions.filter((message) => message.role === "user").length <= 1;
          const nextSummary = autoSummary?.text ?? chat.summary;
          const nextCovered = autoSummary?.coveredCount ?? chat.summaryCoveredCount;
          return {
            ...chat,
            updatedAt: now,
            messages: [...withDescriptions, assistantMessage],
            ...(reply.title && isFirstTurn ? { title: reply.title.slice(0, 120) } : {}),
            ...(nextSummary ? { summary: nextSummary } : {}),
            ...(nextCovered !== undefined ? { summaryCoveredCount: nextCovered } : {}),
          };
        }),
      );

      if (reply.context) {
        setLastTurn({
          estimatedTokens: reply.context.estimatedTokens,
          historyMessages: reply.context.historyMessages,
          systemChars: reply.context.systemChars,
          compacted: reply.context.compacted,
          summaryApplied: reply.context.summaryApplied,
        });
      }
      if (autoSummary) {
        showToast(
          `Context auto-compacted · ${autoSummary.coveredCount} messages summarized`,
          "info",
        );
      }
      scheduleSave(targetChatId);
    } catch {
      const messageText =
        "Network error — the assistant could not be reached. Check your connection and retry.";
      setLastError(messageText);
      appendAssistant({
        id: newId("msg"),
        role: "assistant",
        text: messageText,
        at: new Date().toISOString(),
        error: "network",
      });
      scheduleSave(targetChatId);
    } finally {
      setSending(false);
    }
  }

  async function addFiles(files: File[]) {
    if (files.length === 0) return;
    const images = files.filter((file) => /^image\/(png|jpeg|webp)$/i.test(file.type || ""));
    if (images.length === 0) {
      showToast("Only PNG, JPEG or WebP images are supported.", "error");
      return;
    }
    const room = MAX_LOCAL_ATTACHMENTS - attachmentsRef.current.length;
    if (room <= 0) {
      showToast(`At most ${MAX_LOCAL_ATTACHMENTS} images per message.`, "error");
      return;
    }
    if (images.length > room) {
      showToast(
        `Only ${room} more image${room === 1 ? "" : "s"} allowed (max ${MAX_LOCAL_ATTACHMENTS} per message).`,
        "info",
      );
    }
    setAttaching(true);
    try {
      const chosen = images.slice(0, room);
      const prepared: LocalAttachment[] = [];
      for (let index = 0; index < chosen.length; index += 1) {
        try {
          prepared.push(await prepareImageAttachment(chosen[index], index));
        } catch (error) {
          showToast((error as Error).message, "error");
        }
      }
      if (prepared.length > 0) {
        setAttachments((prev) => [...prev, ...prepared].slice(0, MAX_LOCAL_ATTACHMENTS));
      }
    } finally {
      setAttaching(false);
    }
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => prev.filter((attachment) => attachment.id !== id));
  }

  function handleProposalUpdate(chatId: string, messageId: string, updated: AssistantProposal) {
    setChats((prev) =>
      prev.map((chat) => {
        if (chat.id !== chatId) return chat;
        return {
          ...chat,
          updatedAt: new Date().toISOString(),
          messages: chat.messages.map((message) =>
            message.id === messageId
              ? {
                  ...message,
                  proposals: (message.proposals ?? []).map((proposal) =>
                    proposal.id === updated.id ? updated : proposal,
                  ),
                }
              : message,
          ),
        };
      }),
    );
    scheduleSave(chatId);
    if (updated.status !== "pending") void loadContext();
  }

  function patchChat(
    id: string,
    patch: { title?: string; pinned?: boolean; archived?: boolean; project?: string | null },
  ) {
    const updatedAt = new Date().toISOString();
    const { project: projectPatch, ...basicPatch } = patch;
    setChats((prev) =>
      prev.map((chat) => {
        if (chat.id !== id) return chat;
        const next: AssistantChat = { ...chat, ...basicPatch, updatedAt };
        if (projectPatch === null) delete next.project;
        else if (projectPatch !== undefined) next.project = projectPatch;
        return next;
      }),
    );
    setMetas((prev) =>
      prev
        ? prev.map((meta) =>
            meta.id === id
              ? {
                  ...meta,
                  ...(patch.title !== undefined ? { title: patch.title.slice(0, 120) } : {}),
                  ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
                  ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
                  ...(projectPatch !== undefined
                    ? projectPatch === null
                      ? { project: undefined }
                      : { project: projectPatch }
                    : {}),
                  updatedAt,
                }
              : meta,
          )
        : prev,
    );
    if (syncRef.current.mode !== "github") return;
    const onServer = metasRef.current?.some((meta) => meta.id === id) ?? false;
    if (!onServer) {
      scheduleSave(id, 300);
      return;
    }
    void (async () => {
      try {
        const response = await fetch(`/api/admin/assistant/chats/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = (await response.json().catch(() => ({}))) as {
          saved?: boolean;
          meta?: AssistantChatMeta;
          reason?: string;
          error?: { message?: string };
        };
        if (!response.ok) throw new Error(data.error?.message ?? `Update failed (${response.status})`);
        if (data.saved && data.meta) {
          const updatedMeta = data.meta;
          setMetas((prev) =>
            prev ? prev.map((meta) => (meta.id === id ? updatedMeta : meta)) : prev,
          );
        } else if (data.reason) {
          setLastError(`Chat metadata saved locally only: ${data.reason}`);
        }
      } catch (error) {
        showToast(`Could not update chat: ${(error as Error).message.slice(0, 120)}`, "error");
      }
    })();
  }

  function deleteChat(id: string) {
    setChats((prev) => prev.filter((chat) => chat.id !== id));
    setMetas((prev) => (prev ? prev.filter((meta) => meta.id !== id) : prev));
    if (activeId === id) {
      resetInspectorForChatSwitch();
      setActiveId(null);
    }
    const timer = saveTimersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      saveTimersRef.current.delete(id);
    }
    pendingRef.current.delete(id);
    dirtyRef.current.delete(id);
    refreshPendingCount();
    if (syncRef.current.mode !== "github") return;
    void (async () => {
      try {
        const response = await fetch(`/api/admin/assistant/chats/${encodeURIComponent(id)}`, {
          method: "DELETE",
        });
        const data = (await response.json().catch(() => ({}))) as {
          deleted?: boolean;
          reason?: string;
          error?: { message?: string };
        };
        if (!response.ok) throw new Error(data.error?.message ?? `Delete failed (${response.status})`);
        if (!data.deleted && data.reason) setLastError(`Chat removed here only: ${data.reason}`);
      } catch (error) {
        showToast(
          `Removed locally — GitHub delete failed: ${(error as Error).message.slice(0, 100)}`,
          "error",
        );
      }
    })();
  }

  function resetInspectorForChatSwitch() {
    setActiveSourcesMessageId(null);
    setActiveSourceIndex(null);
    setInspectorMode("context");
  }

  function startNewChat() {
    resetInspectorForChatSwitch();
    setActiveId(null);
    setLastError(null);
    setAttachments([]);
    setLastTurn(null);
    setSidebarOpen(false);
    textareaRef.current?.focus();
  }

  function selectChat(id: string) {
    if (id !== activeId) resetInspectorForChatSwitch();
    setActiveId(id);
    setLastError(null);
  }

  async function copyMessage(message: AssistantChatMessage) {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopiedId(message.id);
      window.setTimeout(
        () => setCopiedId((current) => (current === message.id ? null : current)),
        1500,
      );
    } catch {
      showToast("Could not copy to clipboard", "error");
    }
  }

  function exportChat(format: "md" | "json") {
    if (!activeChat) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    if (format === "md") {
      downloadText(`${activeChat.id}-${stamp}.md`, chatToMarkdown(activeChat), "text/markdown;charset=utf-8");
    } else {
      downloadText(
        `${activeChat.id}-${stamp}.json`,
        JSON.stringify(chatForTransfer(activeChat), null, 2),
        "application/json;charset=utf-8",
      );
    }
    showToast(`Chat exported as ${format === "md" ? "Markdown" : "JSON"}`, "ok");
  }

  async function resolveChatForAction(id: string): Promise<AssistantChat | null> {
    const local = chatsRef.current.find((chat) => chat.id === id);
    if (local) return local;
    if (syncRef.current.mode !== "github") {
      showToast("That chat is not loaded in this browser.", "error");
      return null;
    }
    try {
      const response = await fetch(`/api/admin/assistant/chats/${encodeURIComponent(id)}`, {
        cache: "no-store",
      });
      const data = (await response.json().catch(() => ({}))) as {
        chat?: AssistantChat;
        error?: { message?: string };
      };
      if (!response.ok || !data.chat) {
        showToast(data.error?.message ?? "Could not load that chat.", "error");
        return null;
      }
      const loaded = data.chat;
      setChats((prev) =>
        prev.some((chat) => chat.id === loaded.id) ? prev : [...prev, loaded],
      );
      return loaded;
    } catch {
      showToast("Network error while loading that chat.", "error");
      return null;
    }
  }

  function cloneMessageForCopy(message: AssistantChatMessage): AssistantChatMessage {
    return {
      id: newId("msg"),
      role: message.role,
      text: message.text,
      at: message.at,
      ...(message.attachments?.length
        ? {
            attachments: message.attachments.map((attachment) => {
              const { dataUrl: _dataUrl, ...rest } = attachment;
              void _dataUrl;
              return rest;
            }),
          }
        : {}),
      ...(message.traces?.length
        ? { traces: message.traces.map((trace) => ({ ...trace })) }
        : {}),
      ...(message.sources?.length
        ? { sources: message.sources.map((source) => ({ ...source })) }
        : {}),
      ...(message.provider ? { provider: message.provider } : {}),
      ...(message.model ? { model: message.model } : {}),
      ...(message.attempts?.length
        ? { attempts: message.attempts.map((attempt) => ({ ...attempt })) }
        : {}),
      ...(message.error ? { error: message.error } : {}),
      ...(message.usage ? { usage: { ...message.usage } } : {}),
    };
  }

  async function cloneChat(id: string) {
    const source = await resolveChatForAction(id);
    if (!source) return;
    const nowIso = new Date().toISOString();
    const baseTitle = source.title.replace(/^Copy of\s+/i, "").slice(0, 100);
    const clone: AssistantChat = {
      id: newId("chat"),
      title: `Copy of ${baseTitle}`.slice(0, 120),
      createdAt: nowIso,
      updatedAt: nowIso,
      messages: source.messages.map(cloneMessageForCopy),
      ...(source.pinned ? { pinned: true } : {}),
      ...(source.project ? { project: source.project } : {}),
      ...(source.tags?.length ? { tags: [...source.tags] } : {}),
      ...(source.summary
        ? {
            summary: source.summary,
            ...(source.summaryCoveredCount !== undefined
              ? { summaryCoveredCount: source.summaryCoveredCount }
              : {}),
          }
        : {}),
    };
    setChats((prev) => [clone, ...prev].slice(0, MAX_CHATS));
    resetInspectorForChatSwitch();
    setActiveId(clone.id);
    setLastError(null);
    showToast(`Cloned "${source.title.slice(0, 44)}"`, "ok");
    scheduleSave(clone.id, 200);
  }

  function exportChatById(id: string, format: DownloadFormat) {
    void (async () => {
      const chat = await resolveChatForAction(id);
      if (!chat) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      if (format === "md") {
        downloadText(`${chat.id}-${stamp}.md`, chatToMarkdown(chat), "text/markdown;charset=utf-8");
      } else if (format === "txt") {
        downloadText(`${chat.id}-${stamp}.txt`, chatToText(chat), "text/plain;charset=utf-8");
      } else {
        downloadText(
          `${chat.id}-${stamp}.json`,
          JSON.stringify(chatForTransfer(chat), null, 2),
          "application/json;charset=utf-8",
        );
      }
      showToast(
        `Chat exported as ${format === "md" ? "Markdown" : format === "json" ? "JSON" : "text"}`,
        "ok",
      );
    })();
  }

  async function bulkDownload(ids: string[], format: DownloadFormat) {
    if (ids.length === 0) return;
    const resolved: AssistantChat[] = [];
    for (const id of ids) {
      const local = chatsRef.current.find((chat) => chat.id === id);
      const chat = local ?? (await resolveChatForAction(id));
      if (chat && !resolved.some((entry) => entry.id === chat.id)) resolved.push(chat);
    }
    if (resolved.length === 0) {
      showToast("Could not load the selected chats.", "error");
      return;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    if (format === "json") {
      downloadText(
        `adminassistant-chats-${stamp}.json`,
        JSON.stringify(resolved.map(chatForTransfer), null, 2),
        "application/json;charset=utf-8",
      );
    } else if (format === "txt") {
      downloadText(
        `adminassistant-chats-${stamp}.txt`,
        resolved.map((chat) => chatToText(chat)).join(`\n\n${"=".repeat(60)}\n\n`),
        "text/plain;charset=utf-8",
      );
    } else {
      downloadText(
        `adminassistant-chats-${stamp}.md`,
        resolved.map((chat) => chatToMarkdown(chat)).join("\n\n---\n\n"),
        "text/markdown;charset=utf-8",
      );
    }
    showToast(`Downloaded ${resolved.length} chat${resolved.length === 1 ? "" : "s"}`, "ok");
  }

  async function shareChat(id: string) {
    const chat = await resolveChatForAction(id);
    if (!chat) return;
    const lastAssistant = [...chat.messages]
      .reverse()
      .find((message) => message.role === "assistant" && !message.error);
    const snippet = (lastAssistant?.text ?? chat.messages[chat.messages.length - 1]?.text ?? "").slice(
      0,
      1600,
    );
    const shareText = `AdminAssistant · ${chat.title}\n\n${snippet}`.trim();
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: chat.title, text: shareText });
        showToast("Chat shared.", "ok");
        return;
      } catch (error) {
        if ((error as Error).name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(chatToMarkdown(chat).slice(0, 8000));
      showToast("Share text copied to clipboard.", "ok");
    } catch {
      showToast("Could not share or copy this chat.", "error");
    }
  }

  function reportChat(id: string) {
    if (reports[id]) {
      showToast("Already reported — content review is pending.", "info");
      return;
    }
    const title =
      chatsRef.current.find((chat) => chat.id === id)?.title ??
      metasRef.current?.find((meta) => meta.id === id)?.title ??
      "this chat";
    const next = { ...reports, [id]: new Date().toISOString().slice(0, 16) };
    setReports(next);
    try {
      localStorage.setItem(REPORTS_KEY, JSON.stringify(next));
    } catch {
      // local report marker is best-effort
    }
    showToast(`Reported "${title.slice(0, 48)}" for content review.`, "ok");
  }

  function bulkArchiveChats(ids: string[], archived: boolean) {
    if (ids.length === 0) return;
    for (const id of ids) patchChat(id, { archived });
    showToast(
      archived
        ? `Archived ${ids.length} chat${ids.length === 1 ? "" : "s"}`
        : `Restored ${ids.length} chat${ids.length === 1 ? "" : "s"}`,
      "ok",
    );
  }

  function bulkMoveChats(ids: string[], project: string | null) {
    if (ids.length === 0) return;
    for (const id of ids) patchChat(id, { project });
    showToast(
      project
        ? `Moved ${ids.length} chat${ids.length === 1 ? "" : "s"} to ${project}`
        : `Removed project from ${ids.length} chat${ids.length === 1 ? "" : "s"}`,
      "ok",
    );
  }

  function bulkDeleteChats(ids: string[]) {
    if (ids.length === 0) return;
    for (const id of ids) deleteChat(id);
    showToast(`Deleted ${ids.length} chat${ids.length === 1 ? "" : "s"}`, "ok");
  }

  function openSources(message: AssistantChatMessage, sourceIndex?: number) {
    setActiveSourcesMessageId(message.id);
    setActiveSourceIndex(sourceIndex ?? null);
    setInspectorMode("sources");
    setInspectorOpen(true);
  }

  function closeInspector() {
    setInspectorOpen(false);
    setInspectorMode("context");
    setActiveSourceIndex(null);
  }

  async function handleLogin(event: FormEvent) {
    event.preventDefault();
    setLoggingIn(true);
    setLoginError("");
    try {
      const response = await fetch("/api/admin-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setLoginError(data.error ?? `Login failed (${response.status})`);
        return;
      }
      setPassword("");
      setAuth("in");
      void loadContext();
      void refreshChats(true);
    } catch {
      setLoginError("Network error — check your connection.");
    } finally {
      setLoggingIn(false);
    }
  }

  // Session check + initial sync
  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin-auth", { cache: "no-store" })
      .then((response) => response.json())
      .then((data: { authenticated?: boolean }) => {
        if (cancelled) return;
        if (data.authenticated) {
          setAuth("in");
          void loadContext();
          void refreshChats(true);
        } else {
          setAuth("out");
        }
      })
      .catch(() => {
        if (!cancelled) setAuth("out");
      });
    return () => {
      cancelled = true;
    };
  }, [loadContext, refreshChats]);

  // Persist local cache (data URLs stripped)
  useEffect(() => {
    try {
      localStorage.setItem(
        CHATS_KEY,
        JSON.stringify({ chats: chats.slice(0, MAX_CHATS).map(chatForTransfer) }),
      );
    } catch {
      // ignore quota errors
    }
  }, [chats]);

  useEffect(() => {
    try {
      if (activeId) localStorage.setItem(ACTIVE_KEY, activeId);
      else localStorage.removeItem(ACTIVE_KEY);
    } catch {
      // ignore
    }
  }, [activeId]);

  useEffect(() => {
    try {
      localStorage.setItem(PROVIDER_KEY, provider);
    } catch {
      // ignore
    }
  }, [provider]);

  useEffect(() => {
    try {
      localStorage.setItem(WEB_KEY, allowWebSearch ? "1" : "0");
    } catch {
      // ignore
    }
  }, [allowWebSearch]);

  // Staged status while the server runs tools
  useEffect(() => {
    if (!sending) return;
    const started = Date.now();
    const tick = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 500);
    const rotate = window.setInterval(
      () => setStatusIndex((index) => (index + 1) % 4),
      2400,
    );
    return () => {
      window.clearInterval(tick);
      window.clearInterval(rotate);
    };
  }, [sending]);

  // Auto-scroll to the newest message
  useEffect(() => {
    if (auth !== "in") return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    scroller.scrollTo({
      top: scroller.scrollHeight,
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [activeChat?.messages.length, sending, reduceMotion, activeId, auth]);

  // Lazily load a selected chat from GitHub
  useEffect(() => {
    if (sync.mode !== "github" || !activeId) return;
    if (chatsRef.current.some((chat) => chat.id === activeId)) return;
    if (failedLoadIds.includes(activeId)) return;
    if (!metasRef.current?.some((meta) => meta.id === activeId)) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`/api/admin/assistant/chats/${encodeURIComponent(activeId)}`, {
          cache: "no-store",
        });
        const data = (await response.json().catch(() => ({}))) as {
          chat?: AssistantChat | null;
          error?: { message?: string };
        };
        if (cancelled) return;
        if (!response.ok || !data.chat) {
          setFailedLoadIds((prev) => (prev.includes(activeId) ? prev : [...prev, activeId]));
          showToast(data.error?.message ?? "Could not load that chat from GitHub.", "error");
          return;
        }
        const loaded = data.chat;
        setChats((prev) =>
          prev.some((chat) => chat.id === loaded.id) ? prev : [...prev, loaded],
        );
      } catch {
        if (!cancelled) {
          setFailedLoadIds((prev) => (prev.includes(activeId) ? prev : [...prev, activeId]));
          showToast("Network error while loading chat.", "error");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeId, chats, failedLoadIds, metas, showToast, sync.mode]);

  // Retry pending GitHub chat saves
  useEffect(() => {
    if (sync.mode !== "github" || pendingCount === 0) return;
    const timer = window.setInterval(() => {
      for (const id of Array.from(pendingRef.current)) void saveFnRef.current(id);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [pendingCount, sync.mode]);

  // Toast auto-dismiss
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(
      () => setToast((current) => (current?.id === toast.id ? null : current)),
      toast.tone === "error" ? 5200 : 3200,
    );
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Clear pending save timers on unmount
  useEffect(
    () => () => {
      for (const timer of saveTimersRef.current.values()) window.clearTimeout(timer);
      saveTimersRef.current.clear();
    },
    [],
  );

  // Escape closes mobile drawers unless a menu/dialog already handled it.
  useEffect(() => {
    if (!sidebarOpen && !inspectorOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector('[role="menu"], [role="alertdialog"]')) return;
      setSidebarOpen(false);
      setInspectorOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [sidebarOpen, inspectorOpen]);

  if (auth === "checking") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#08080a] text-zinc-300">
        <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-zinc-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Checking admin session…
        </div>
      </div>
    );
  }

  if (auth === "out") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#08080a] px-4">
        <div className="w-full max-w-sm rounded-2xl border border-white/[0.08] bg-[#101013] p-7 shadow-2xl">
          <div className="mb-6 flex items-center gap-3">
            <div
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#ff9800]/30 bg-[#ff9800]/10"
              style={{ color: BRAND }}
            >
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-zinc-100">AdminAssistant</h1>
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-500">
                Admin access only
              </p>
            </div>
          </div>
          <form onSubmit={handleLogin} className="space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-zinc-400">Admin password</span>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoFocus
                  autoComplete="current-password"
                  className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2.5 pr-10 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-[#ff9800]/60 focus:outline-none"
                  placeholder="Enter admin password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((visible) => !visible)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </label>
            {loginError ? (
              <p className="flex items-start gap-1.5 text-xs text-red-400" role="alert">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {loginError}
              </p>
            ) : null}
            <button
              type="submit"
              disabled={loggingIn || !password}
              className="flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{ backgroundColor: BRAND }}
            >
              {loggingIn ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {loggingIn ? "Checking…" : "Unlock Assistant"}
            </button>
          </form>
          <p className="mt-4 text-center text-[11px] text-zinc-500">
            Same admin session as{" "}
            <Link
              href="/admin"
              className="text-zinc-300 underline underline-offset-2 hover:text-[#ff9800]"
            >
              Admin Studio
            </Link>
            .
          </p>
        </div>
      </div>
    );
  }

  const sidebar = (
    <ChatSidebar
      chats={sidebarItems}
      activeId={activeId}
      sync={syncForSidebar}
      refreshing={metasLoading}
      projects={PROJECTS}
      reportedIds={Object.keys(reports)}
      onRefresh={() => void refreshChats(false)}
      onSelect={selectChat}
      onNew={startNewChat}
      onDelete={deleteChat}
      onRename={(id, title) => patchChat(id, { title })}
      onTogglePin={(id, pinned) => patchChat(id, { pinned })}
      onToggleArchive={(id, archived) => patchChat(id, { archived })}
      onClone={(id) => void cloneChat(id)}
      onShare={(id) => void shareChat(id)}
      onDownload={(id, format) => exportChatById(id, format)}
      onMoveToProject={(id, project) => patchChat(id, { project })}
      onReport={reportChat}
      onBulkArchive={(ids, archived) => bulkArchiveChats(ids, archived)}
      onBulkDelete={bulkDeleteChats}
      onBulkDownload={(ids, format) => void bulkDownload(ids, format)}
      onBulkMove={(ids, project) => bulkMoveChats(ids, project)}
      onClose={() => setSidebarOpen(false)}
    />
  );

  const inspector =
    inspectorMode === "sources" ? (
      <SourcesPanel
        sources={activeSources}
        activeIndex={activeSourceIndex}
        onSelect={(index) => setActiveSourceIndex(index)}
        onSwitchToContext={() => {
          setInspectorMode("context");
          setActiveSourceIndex(null);
        }}
        onClose={closeInspector}
        reduceMotion={Boolean(reduceMotion)}
      />
    ) : (
      <ContextRail
        context={context}
        loading={contextLoading}
        usage={usage}
        onRefresh={() => void loadContext()}
        onClose={closeInspector}
      />
    );

  const storagePill = sync.mode === "github" ? (
    <span
      className="hidden items-center gap-1.5 font-mono text-[10px] text-zinc-500 md:inline-flex"
      title={`GitHub sync · ${sync.repo ?? ""}/${sync.path ?? ""}`}
    >
      <Cloud className="h-3 w-3 text-emerald-400/80" aria-hidden />
      GitHub
      {pendingCount > 0 ? <span className="text-amber-300">· {pendingCount} pending</span> : null}
    </span>
  ) : sync.mode === "local" ? (
    <span
      className="hidden items-center gap-1.5 font-mono text-[10px] text-zinc-500 md:inline-flex"
      title={sync.reason}
    >
      <HardDrive className="h-3 w-3 text-amber-400/80" aria-hidden />
      Local
    </span>
  ) : null;

  return (
    <div className="flex h-dvh overflow-hidden bg-[#08080a] text-zinc-100">
      {/* Desktop sidebar */}
      <aside className="hidden w-72 shrink-0 border-r border-white/[0.05] lg:block">{sidebar}</aside>

      {/* Mobile sidebar drawer */}
      <AnimatePresence>
        {sidebarOpen ? (
          <motion.div
            key="sidebar-drawer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-50 flex lg:hidden"
          >
            <div
              className="absolute inset-0 bg-black/70 backdrop-blur-sm"
              onClick={() => setSidebarOpen(false)}
              aria-hidden
            />
            <motion.aside
              initial={reduceMotion ? false : { x: -280 }}
              animate={{ x: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { x: -280 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="relative z-10 h-full w-[82vw] max-w-xs border-r border-white/[0.08] shadow-2xl"
              aria-label="Chat history"
            >
              {sidebar}
            </motion.aside>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* Main column */}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.05] bg-[#08080a]/90 px-3 py-2 backdrop-blur sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open chat history"
              className={`${ICON_BTN} lg:hidden`}
            >
              <Menu className="h-4 w-4" aria-hidden />
            </button>
            <Link
              href="/admin"
              aria-label="Back to Admin Studio"
              className={`${ICON_BTN} hidden sm:inline-flex`}
              title="Back to Admin Studio"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden />
            </Link>
            <BrandMark className="h-[18px] w-[18px] shrink-0 text-[#ff9800]" />
            <div className="min-w-0 leading-tight">
              <h1 className="truncate text-[13px] font-semibold tracking-tight text-zinc-100">
                AdminAssistant
              </h1>
              <p className="hidden truncate text-[11px] text-zinc-500 sm:block">
                {activeChat ? activeChat.title : "New conversation"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {storagePill}
            <span
              className="hidden items-center gap-1.5 font-mono text-[10px] text-zinc-500 xl:inline-flex"
              title="Active provider chain"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${providerPillOk ? "bg-emerald-400" : "bg-amber-400"}`}
                aria-hidden
              />
              <span className="max-w-[240px] truncate">{providerPillText}</span>
            </span>
            {activeChat ? (
              <>
                <button
                  type="button"
                  onClick={() => exportChat("md")}
                  className={`${ICON_BTN} hidden sm:inline-flex`}
                  aria-label="Export chat as Markdown"
                  title="Export chat as Markdown"
                >
                  <FileText className="h-4 w-4" aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => exportChat("json")}
                  className={`${ICON_BTN} hidden sm:inline-flex`}
                  aria-label="Export chat as JSON"
                  title="Export chat as JSON"
                >
                  <Braces className="h-4 w-4" aria-hidden />
                </button>
              </>
            ) : null}
            <button
              type="button"
              onClick={() => {
                setInspectorMode("context");
                setInspectorOpen(true);
              }}
              aria-label="Open context inspector"
              title="Context inspector"
              className={`${ICON_BTN} xl:hidden`}
            >
              <Info className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </header>

        {lastError ? (
          <div
            className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/20 bg-amber-500/[0.06] px-3 py-1.5 text-[11px] text-amber-200 sm:px-4"
            role="status"
          >
            <span className="min-w-0 break-words">{lastError}</span>
            <button
              type="button"
              onClick={() => setLastError(null)}
              className="shrink-0 font-mono text-[10px] uppercase tracking-widest text-amber-300 hover:text-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        <div className="relative min-h-0 flex-1">
          <div ref={scrollRef} className="h-full overflow-y-auto pr-7 sm:pr-0">
            <MessageList
              messages={messages}
              {...(activeChat?.summary ? { summary: activeChat.summary } : {})}
              {...(activeChat?.summaryCoveredCount !== undefined
                ? { summaryCoveredCount: activeChat.summaryCoveredCount }
                : {})}
              sending={sending}
              statusIndex={statusIndex}
              elapsed={elapsed}
              compacting={compacting}
              loadingChat={chatLoading}
              reduceMotion={Boolean(reduceMotion)}
              copiedId={copiedId}
              context={context}
              onCopyMessage={(message) => void copyMessage(message)}
              onProposalUpdate={(messageId, proposal) => {
                if (activeChat) handleProposalUpdate(activeChat.id, messageId, proposal);
              }}
              onToast={(text, tone) => showToast(text, tone)}
              onOpenImage={(image) => setLightbox(image)}
              onPickStarter={(prompt) => {
                setInput(prompt);
                textareaRef.current?.focus();
              }}
              onOpenSources={openSources}
              activeSourcesMessageId={
                inspectorMode === "sources" ? (sourcesMessage?.id ?? null) : null
              }
              onRegenerate={(message) => void sendMessage(undefined, message)}
              startersDisabled={sending || noProviderReady}
              bottomRef={bottomRef}
            />
          </div>
          <ConversationTimeline
            items={timelineItems}
            scrollRef={scrollRef}
            reduceMotion={Boolean(reduceMotion)}
          />
        </div>

        <Composer
          input={input}
          onInputChange={setInput}
          onSend={() => void sendMessage()}
          onCompact={() => {
            if (activeChat) void compactChat(activeChat);
            else showToast("No active chat to compact.", "info");
          }}
          sending={sending}
          compacting={compacting}
          provider={provider}
          onProviderChange={setProvider}
          context={context}
          allowWebSearch={allowWebSearch}
          onToggleWeb={() => setAllowWebSearch((value) => !value)}
          attachments={attachments}
          attaching={attaching}
          onAddFiles={(files) => void addFiles(files)}
          onRemoveAttachment={removeAttachment}
          onOpenAttachment={(image) => setLightbox(image)}
          messageCount={messages.length}
          lastError={null}
          onDismissError={() => setLastError(null)}
          providerBlocked={providerBlocked}
          noProviderReady={noProviderReady}
          textareaRef={textareaRef}
        />
      </main>

      {/* Desktop inspector */}
      <aside className="hidden w-80 shrink-0 border-l border-white/[0.08] xl:block">{inspector}</aside>

      {/* Mobile inspector drawer */}
      <AnimatePresence>
        {inspectorOpen ? (
          <motion.div
            key="inspector-drawer"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-50 flex justify-end xl:hidden"
          >
            <div
              className="absolute inset-0 bg-black/70 backdrop-blur-sm"
              onClick={() => setInspectorOpen(false)}
              aria-hidden
            />
            <motion.aside
              initial={reduceMotion ? false : { x: 320 }}
              animate={{ x: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { x: 320 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="relative z-10 h-full w-[86vw] max-w-sm border-l border-white/[0.08] shadow-2xl"
              aria-label={inspectorMode === "sources" ? "Search results" : "Context inspector"}
            >
              {inspector}
            </motion.aside>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <ImageLightbox image={lightbox} onClose={closeLightbox} />

      {/* Toast */}
      <AnimatePresence>
        {toast ? (
          <motion.div
            key={toast.id}
            initial={reduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
            transition={{ duration: 0.18 }}
            role={toast.tone === "error" ? "alert" : "status"}
            aria-live={toast.tone === "error" ? "assertive" : "polite"}
            className={`fixed bottom-4 left-1/2 z-[80] flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-lg border px-3 py-2 text-xs shadow-2xl ${
              toast.tone === "ok"
                ? "border-emerald-400/30 bg-[#0e1a14] text-emerald-100"
                : toast.tone === "error"
                  ? "border-red-400/35 bg-[#1a0e0e] text-red-100"
                  : "border-white/[0.12] bg-[#141418] text-zinc-200"
            }`}
          >
            {toast.tone === "ok" ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden />
            ) : toast.tone === "error" ? (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-300" aria-hidden />
            ) : (
              <Info className="h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden />
            )}
            <span className="min-w-0 break-words">{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="ml-1 shrink-0 rounded p-0.5 text-current opacity-60 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
