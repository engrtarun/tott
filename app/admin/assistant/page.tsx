"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  Copy,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Lock,
  Menu,
  Plus,
  Send,
  ShieldCheck,
  User,
} from "lucide-react";
import type {
  AssistantChat,
  AssistantChatMessage,
  AssistantContextSnapshot,
  AssistantTurnResponse,
  ProviderAttempt,
} from "@/lib/admin-assistant/types";
import AssistantMarkdown from "@/components/admin/assistant/AssistantMarkdown";
import ToolTraceList from "@/components/admin/assistant/ToolTraceList";
import ContextRail from "@/components/admin/assistant/ContextRail";
import ChatSidebar from "@/components/admin/assistant/ChatSidebar";

const BRAND = "#ff9800";
const CHATS_KEY = "tott_admin_assistant_chats_v1";
const ACTIVE_KEY = "tott_admin_assistant_active_v1";
const PROVIDER_KEY = "tott_admin_assistant_provider_v1";
const MAX_CHATS = 60;

const STARTERS: Array<{ label: string; prompt: string }> = [
  {
    label: "Architecture",
    prompt: "Poore project ka architecture samjhao — kya kya modules hain aur kaise connect hote hain?",
  },
  {
    label: "Database",
    prompt: "MongoDB me kaunsi collections hain, kitni movies hain, aur latest 5 movies dikhao.",
  },
  {
    label: "Link health",
    prompt: "Dead links ka health status batao — counts aur koi pending decisions.",
  },
  {
    label: "Trailer runs",
    prompt: "Trailer automation ke last runs kaisa raha — status aur summary batao.",
  },
  {
    label: "Providers",
    prompt: "Admin settings me kaun sa AI provider active hai aur kaun configured hai?",
  },
  {
    label: "Code logic",
    prompt: "lib/dead-link.ts ka logic samjhao aur batao kaunse functions kya karte hain.",
  },
];

const STATUS_LABELS = [
  "Reading project context",
  "Planning tool calls",
  "Gathering evidence",
  "Writing the answer",
];

function newId(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "getRandomValues" in crypto
      ? Array.from(crypto.getRandomValues(new Uint8Array(4)))
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join("")
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${random}`;
}

function deriveTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New chat";
  return cleaned.length > 48 ? `${cleaned.slice(0, 45).trim()}…` : cleaned;
}

function formatClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

function sanitizeChats(raw: unknown): AssistantChat[] {
  if (!Array.isArray(raw)) return [];
  const chats: AssistantChat[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.id !== "string" || typeof record.title !== "string") continue;
    const messages: AssistantChatMessage[] = [];
    if (Array.isArray(record.messages)) {
      for (const message of record.messages) {
        if (!message || typeof message !== "object") continue;
        const item = message as Record<string, unknown>;
        if (item.role !== "user" && item.role !== "assistant") continue;
        if (typeof item.text !== "string") continue;
        messages.push({
          id: typeof item.id === "string" ? item.id : newId("msg"),
          role: item.role,
          text: item.text,
          at: typeof item.at === "string" ? item.at : new Date().toISOString(),
          ...(Array.isArray(item.traces) ? { traces: item.traces } : {}),
          ...(typeof item.provider === "string" ? { provider: item.provider } : {}),
          ...(typeof item.model === "string" ? { model: item.model } : {}),
          ...(Array.isArray(item.attempts) ? { attempts: item.attempts } : {}),
          ...(typeof item.error === "string" ? { error: item.error } : {}),
        });
      }
    }
    chats.push({
      id: record.id,
      title: record.title,
      createdAt: typeof record.createdAt === "string" ? record.createdAt : new Date().toISOString(),
      updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : new Date().toISOString(),
      messages: messages.slice(-200),
    });
    if (chats.length >= MAX_CHATS) break;
  }
  return chats;
}

function loadInitialChats(): AssistantChat[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(CHATS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { chats?: unknown };
    return sanitizeChats(parsed?.chats);
  } catch {
    return [];
  }
}

function loadInitialActiveId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

function loadInitialProvider(): string {
  if (typeof window === "undefined") return "auto";
  try {
    const saved = localStorage.getItem(PROVIDER_KEY);
    return saved && ["auto", "groq", "openrouter", "qwen"].includes(saved) ? saved : "auto";
  } catch {
    return "auto";
  }
}

function decodeProviderAttempts(attempts?: ProviderAttempt[]): string[] {
  if (!attempts || attempts.length <= 1) return [];
  return attempts.map(
    (attempt) =>
      `${attempt.provider}/${attempt.model}: ${attempt.ok ? `ok ${attempt.ms}ms` : (attempt.errorClass ?? "failed")}`,
  );
}

function ProviderSelect({
  value,
  onChange,
  disabled,
  context,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  context: AssistantContextSnapshot | null;
}) {
  const openRouterReady = Boolean(context?.providers.openrouter.configured);
  return (
    <label className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-zinc-500">
      <span className="sr-only">Provider</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        aria-label="Assistant provider"
        className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-1 font-mono text-[11px] normal-case tracking-normal text-zinc-300 focus:border-[#ff9800]/50 focus:outline-none disabled:opacity-50"
      >
        <option value="auto">Auto · Groq first</option>
        <option value="groq">Groq only</option>
        <option value="openrouter" disabled={!openRouterReady}>
          OpenRouter {openRouterReady ? "" : "(later)"}
        </option>
        <option value="qwen" disabled>
          Qwen (later)
        </option>
      </select>
    </label>
  );
}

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

  // Chats (hydrated from localStorage in the state initializers; the page
  // renders the auth screen first, so server and client HTML still match)
  const [chats, setChats] = useState<AssistantChat[]>(loadInitialChats);
  const [activeId, setActiveId] = useState<string | null>(loadInitialActiveId);
  const [provider, setProvider] = useState(loadInitialProvider);

  // Composer / turn
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [statusIndex, setStatusIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [lastError, setLastError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Layout
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const activeChat = useMemo(
    () => chats.find((chat) => chat.id === activeId) ?? null,
    [chats, activeId],
  );

  const loadContext = useCallback(async () => {
    setContextLoading(true);
    try {
      const response = await fetch("/api/admin/assistant", { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as { context?: AssistantContextSnapshot };
      if (data.context) setContext(data.context);
    } catch {
      // Context rail keeps its skeleton and the chat still works.
    } finally {
      setContextLoading(false);
    }
  }, []);

  // Session check
  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin-auth", { cache: "no-store" })
      .then((response) => response.json())
      .then((data: { authenticated?: boolean }) => {
        if (cancelled) return;
        if (data.authenticated) {
          setAuth("in");
          void loadContext();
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
  }, [loadContext]);

  // Persist local chats
  useEffect(() => {
    try {
      localStorage.setItem(CHATS_KEY, JSON.stringify({ chats: chats.slice(0, MAX_CHATS) }));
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

  // Staged status while the server runs tools
  useEffect(() => {
    if (!sending) return;
    const started = Date.now();
    const tick = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 500);
    const rotate = window.setInterval(
      () => setStatusIndex((index) => (index + 1) % STATUS_LABELS.length),
      2400,
    );
    return () => {
      window.clearInterval(tick);
      window.clearInterval(rotate);
    };
  }, [sending]);

  // Auto scroll
  useEffect(() => {
    bottomRef.current?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "end",
    });
  }, [activeChat?.messages.length, sending, reduceMotion]);

  // Auto-grow textarea
  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 180)}px`;
  }, [input]);

  const handleLogin = async (event: FormEvent) => {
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
    } catch {
      setLoginError("Network error — check your connection.");
    } finally {
      setLoggingIn(false);
    }
  };

  const sendMessage = useCallback(
    async (override?: string) => {
      const text = (override ?? input).trim();
      if (!text || sending) return;
      setLastError(null);

      let chatId = activeId;
      let createdNew = false;
      const nowIso = new Date().toISOString();

      if (!chatId) {
        const fresh: AssistantChat = {
          id: newId("chat"),
          title: deriveTitle(text),
          createdAt: nowIso,
          updatedAt: nowIso,
          messages: [],
        };
        chatId = fresh.id;
        createdNew = true;
        setChats((previous) => [fresh, ...previous]);
        setActiveId(fresh.id);
      }

      const history = (activeChat?.messages ?? [])
        .filter((message) => !message.error)
        .map((message) => ({ role: message.role, text: message.text, at: message.at }));

      const userMessage: AssistantChatMessage = {
        id: newId("msg"),
        role: "user",
        text,
        at: nowIso,
      };

      setChats((previous) =>
        previous.map((chat) =>
          chat.id === chatId
            ? {
                ...chat,
                updatedAt: nowIso,
                messages: [...chat.messages, userMessage],
              }
            : chat,
        ),
      );
      setInput("");
      setSending(true);
      setStatusIndex(0);
      setElapsed(0);

      const appendAssistant = (message: AssistantChatMessage) => {
        setChats((previous) =>
          previous.map((chat) =>
            chat.id === chatId
              ? { ...chat, updatedAt: new Date().toISOString(), messages: [...chat.messages, message] }
              : chat,
          ),
        );
      };

      try {
        const response = await fetch("/api/admin/assistant", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: text, history, provider }),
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
          return;
        }

        const reply = data as AssistantTurnResponse;
        appendAssistant({
          id: newId("msg"),
          role: "assistant",
          text: reply.reply,
          at: new Date().toISOString(),
          traces: reply.traces,
          provider: reply.provider,
          model: reply.model,
          attempts: reply.attempts,
        });

        if (reply.title) {
          setChats((previous) =>
            previous.map((chat) => {
              if (chat.id !== chatId) return chat;
              const userCount = chat.messages.filter((message) => message.role === "user").length;
              return createdNew || userCount <= 1 ? { ...chat, title: reply.title! } : chat;
            }),
          );
        }
      } catch {
        const messageText = "Network error — the assistant could not be reached. Check your connection and retry.";
        setLastError(messageText);
        appendAssistant({
          id: newId("msg"),
          role: "assistant",
          text: messageText,
          at: new Date().toISOString(),
          error: "network",
        });
      } finally {
        setSending(false);
      }
    },
    [activeChat, activeId, input, provider, sending],
  );

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendMessage();
    }
  };

  const startNewChat = () => {
    setActiveId(null);
    setLastError(null);
    setSidebarOpen(false);
    textareaRef.current?.focus();
  };

  const deleteChat = (id: string) => {
    setChats((previous) => previous.filter((chat) => chat.id !== id));
    if (activeId === id) setActiveId(null);
  };

  const renameChat = (id: string, title: string) => {
    setChats((previous) =>
      previous.map((chat) => (chat.id === id ? { ...chat, title } : chat)),
    );
  };

  const copyMessage = async (message: AssistantChatMessage) => {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopiedId(message.id);
      window.setTimeout(() => setCopiedId((current) => (current === message.id ? null : current)), 1500);
    } catch {
      // Clipboard can be blocked; silently ignore.
    }
  };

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
            <Link href="/admin" className="text-zinc-300 underline underline-offset-2 hover:text-[#ff9800]">
              Admin Studio
            </Link>
            .
          </p>
        </div>
      </div>
    );
  }

  const messages = activeChat?.messages ?? [];
  const providerBlocked =
    provider === "groq" && context !== null && !context.providers.groq.configured;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#08080a] text-zinc-100">
      {/* Header */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] bg-[#0b0b0e] px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open chat list"
            className="rounded-md p-2 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>
          <Link
            href="/admin"
            className="hidden items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 sm:inline-flex"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Admin Studio
          </Link>
          <div className="hidden h-5 w-px bg-white/10 sm:block" />
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#ff9800]/30 bg-[#ff9800]/10 text-[#ff9800]">
              <Bot className="h-3.5 w-3.5" />
            </span>
            <span className="truncate text-sm font-semibold tracking-tight text-zinc-100">
              AdminAssistant
            </span>
            <span className="hidden rounded border border-white/10 bg-white/[0.03] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.16em] text-zinc-500 md:inline">
              Phase 1 · read-only
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <span className="hidden items-center gap-1.5 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-1 font-mono text-[10px] text-zinc-400 sm:inline-flex">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                context?.providers.groq.configured ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
            {context?.providers.groq.configured
              ? `Groq · ${context.providers.groq.model}`
              : context
                ? "Groq not configured"
                : "Checking provider…"}
          </span>
          <button
            type="button"
            onClick={startNewChat}
            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-300 transition-colors hover:border-[#ff9800]/40 hover:text-[#ff9800] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">New chat</span>
          </button>
          <button
            type="button"
            onClick={() => setInspectorOpen(true)}
            aria-label="Open context inspector"
            className="rounded-md p-2 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 xl:hidden"
          >
            <Info className="h-4 w-4" />
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Desktop sidebar */}
        <aside className="hidden w-64 shrink-0 border-r border-white/[0.08] lg:block">
          <ChatSidebar
            chats={chats}
            activeId={activeId}
            onSelect={setActiveId}
            onNew={startNewChat}
            onDelete={deleteChat}
            onRename={renameChat}
          />
        </aside>

        {/* Thread + composer */}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            className="relative min-h-0 flex-1 overflow-y-auto"
            role="log"
            aria-live="polite"
            aria-label="Conversation"
          >
            {/* subtle grid backdrop, no glow */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 opacity-[0.35]"
              style={{
                backgroundImage:
                  "linear-gradient(to right, rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.035) 1px, transparent 1px)",
                backgroundSize: "44px 44px",
                maskImage: "linear-gradient(to bottom, black, transparent 70%)",
                WebkitMaskImage: "linear-gradient(to bottom, black, transparent 70%)",
              }}
            />

            {messages.length === 0 && !sending ? (
              <div className="relative mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center px-4 py-10 sm:px-6">
                <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.24em] text-[#ff9800]/80">
                  TOTT · mission control
                </div>
                <h1 className="text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
                  Ask the codebase.
                </h1>
                <p className="mt-3 max-w-xl text-sm leading-relaxed text-zinc-400">
                  Grounded answers about TOTT&apos;s code, MongoDB catalogue, link health and trailer
                  automation. Every claim runs through read-only tools with a visible trace.
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-zinc-500">
                  <span className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-white/[0.02] px-2 py-1">
                    <ShieldCheck className="h-3 w-3 text-emerald-400" />
                    Read-only
                  </span>
                  <span className="rounded border border-white/[0.08] bg-white/[0.02] px-2 py-1">
                    {context ? `${context.knowledge.files} files indexed` : "Loading snapshot…"}
                  </span>
                  <span className="rounded border border-white/[0.08] bg-white/[0.02] px-2 py-1">
                    {context ? `${context.tools.length} tools` : "…"}
                  </span>
                </div>

                <div className="mt-8 grid gap-2 sm:grid-cols-2">
                  {STARTERS.map((starter) => (
                    <button
                      key={starter.label}
                      type="button"
                      onClick={() => void sendMessage(starter.prompt)}
                      disabled={sending || providerBlocked}
                      className="group rounded-xl border border-white/[0.08] bg-[#0e0e11]/80 p-3.5 text-left transition-colors hover:border-[#ff9800]/35 hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:opacity-50"
                    >
                      <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-500 transition-colors group-hover:text-[#ff9800]">
                        {starter.label}
                      </div>
                      <div className="mt-1.5 text-[13px] leading-snug text-zinc-300">
                        {starter.prompt}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="relative mx-auto w-full max-w-3xl space-y-6 px-4 py-6 sm:px-6">
                {messages.map((message) => {
                  const isUser = message.role === "user";
                  const diagnostic = decodeProviderAttempts(message.attempts);
                  return (
                    <motion.div
                      key={message.id}
                      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.18, ease: "easeOut" }}
                      className={isUser ? "flex justify-end" : ""}
                    >
                      {isUser ? (
                        <div className="max-w-[92%] rounded-2xl rounded-br-md border border-white/[0.08] bg-white/[0.055] px-4 py-3">
                          <div className="mb-1 flex items-center justify-end gap-1.5 font-mono text-[10px] uppercase tracking-widest text-zinc-500">
                            You · {formatClock(message.at)}
                            <User className="h-3 w-3" />
                          </div>
                          <div className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-100">
                            {message.text}
                          </div>
                        </div>
                      ) : (
                        <div className="group">
                          <div className="mb-1.5 flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#ff9800]/90">
                              Assistant
                            </span>
                            {message.provider ? (
                              <span className="rounded border border-white/[0.08] bg-white/[0.02] px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">
                                {message.provider}/{message.model}
                              </span>
                            ) : null}
                            <span className="font-mono text-[10px] text-zinc-600">
                              {formatClock(message.at)}
                            </span>
                            {!message.error ? (
                              <button
                                type="button"
                                onClick={() => void copyMessage(message)}
                                aria-label="Copy reply"
                                className="rounded p-1 text-zinc-600 opacity-0 transition-opacity hover:bg-white/[0.06] hover:text-zinc-300 focus-visible:opacity-100 group-hover:opacity-100"
                              >
                                {copiedId === message.id ? (
                                  <Check className="h-3 w-3 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                              </button>
                            ) : null}
                          </div>

                          {message.error ? (
                            <div
                              className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/[0.07] px-4 py-3 text-sm text-red-200"
                              role="alert"
                            >
                              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                              <div className="min-w-0 space-y-1">
                                <p className="font-medium text-red-100">Assistant could not answer</p>
                                <p className="break-words text-[13px] text-red-200/90">{message.text}</p>
                              </div>
                            </div>
                          ) : (
                            <div className="rounded-2xl rounded-tl-md border border-white/[0.08] bg-[#0e0e11]/85 px-4 py-3">
                              <AssistantMarkdown text={message.text} />
                            </div>
                          )}

                          {diagnostic.length > 0 ? (
                            <div className="mt-1.5 font-mono text-[10px] text-zinc-600">
                              attempts · {diagnostic.join(" → ")}
                            </div>
                          ) : null}

                          {message.traces && message.traces.length > 0 ? (
                            <ToolTraceList traces={message.traces} />
                          ) : null}
                        </div>
                      )}
                    </motion.div>
                  );
                })}

                {sending ? (
                  <div className="flex items-start gap-3" aria-live="polite">
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#ff9800]/30 bg-[#ff9800]/10 text-[#ff9800]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-mono text-xs text-zinc-300">
                        <span>{STATUS_LABELS[statusIndex]}</span>
                        <motion.span
                          className="inline-flex gap-0.5"
                          aria-hidden
                          animate={reduceMotion ? undefined : { opacity: [0.35, 1, 0.35] }}
                          transition={{ duration: 1.2, repeat: Infinity }}
                        >
                          <span>.</span>
                          <span>.</span>
                          <span>.</span>
                        </motion.span>
                        <span className="text-zinc-600">{elapsed}s</span>
                      </div>
                      <p className="mt-1 text-[11px] text-zinc-500">
                        Tools run server-side; the trace appears with the reply.
                      </p>
                    </div>
                  </div>
                ) : null}

                <div ref={bottomRef} />
              </div>
            )}
          </div>

          {/* Composer */}
          <div className="shrink-0 border-t border-white/[0.08] bg-[#0b0b0e] px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-4">
            <div className="mx-auto w-full max-w-3xl">
              {context && !context.providers.groq.configured ? (
                <div className="mb-2 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/[0.07] px-3 py-2 text-xs text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    Groq is not configured. Set <code className="font-mono text-amber-100">GROQ_API_KEY</code> on the
                    server or save a Groq key in Admin → Trailer Automation → Settings.
                  </span>
                </div>
              ) : null}
              {lastError ? (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-red-500/25 bg-red-500/[0.06] px-3 py-2 text-xs text-red-200">
                  <span className="min-w-0 break-words">{lastError}</span>
                  <button
                    type="button"
                    onClick={() => setLastError(null)}
                    className="shrink-0 font-mono text-[10px] uppercase tracking-widest text-red-300 hover:text-red-100"
                  >
                    Dismiss
                  </button>
                </div>
              ) : null}

              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void sendMessage();
                }}
                className="rounded-xl border border-white/[0.1] bg-[#101014] transition-colors focus-within:border-[#ff9800]/45"
              >
                <label htmlFor="assistant-input" className="sr-only">
                  Message AdminAssistant
                </label>
                <textarea
                  id="assistant-input"
                  ref={textareaRef}
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  rows={1}
                  maxLength={4000}
                  disabled={sending}
                  placeholder={
                    providerBlocked
                      ? "Configure Groq to start chatting…"
                      : "Ask about code, database, health, settings…"
                  }
                  className="block max-h-[180px] w-full resize-none bg-transparent px-3.5 pt-3 text-sm leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:outline-none disabled:opacity-60"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2.5 pt-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <ProviderSelect
                      value={provider}
                      onChange={setProvider}
                      disabled={sending}
                      context={context}
                    />
                    {input.length > 3000 ? (
                      <span className="font-mono text-[10px] text-amber-400">
                        {input.length}/4000
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="hidden font-mono text-[10px] text-zinc-600 sm:inline">
                      Enter ↵ send · Shift+Enter newline
                    </span>
                    <button
                      type="submit"
                      disabled={sending || !input.trim() || providerBlocked}
                      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold text-black transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0b0e] disabled:cursor-not-allowed disabled:opacity-40"
                      style={{ backgroundColor: BRAND }}
                    >
                      {sending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      {sending ? "Working" : "Send"}
                    </button>
                  </div>
                </div>
              </form>
              <p className="mt-2 text-center font-mono text-[10px] text-zinc-600">
                Read-only phase · no database or file changes can be made from chat
              </p>
            </div>
          </div>
        </main>

        {/* Desktop inspector */}
        <aside className="hidden w-80 shrink-0 border-l border-white/[0.08] xl:block">
          <ContextRail context={context} loading={contextLoading} onRefresh={() => void loadContext()} />
        </aside>
      </div>

      {/* Mobile chat drawer */}
      <AnimatePresence>
        {sidebarOpen ? (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 z-40 bg-black/60 lg:hidden"
              onClick={() => setSidebarOpen(false)}
            />
            <motion.aside
              initial={reduceMotion ? false : { x: -290 }}
              animate={{ x: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { x: -290 }}
              transition={{ type: "spring", stiffness: 340, damping: 34 }}
              className="fixed inset-y-0 left-0 z-50 w-[280px] max-w-[85vw] border-r border-white/[0.08] shadow-2xl lg:hidden"
            >
              <ChatSidebar
                chats={chats}
                activeId={activeId}
                onSelect={(id) => {
                  setActiveId(id);
                  setSidebarOpen(false);
                }}
                onNew={startNewChat}
                onDelete={deleteChat}
                onRename={renameChat}
                onClose={() => setSidebarOpen(false)}
              />
            </motion.aside>
          </>
        ) : null}
      </AnimatePresence>

      {/* Mobile inspector drawer */}
      <AnimatePresence>
        {inspectorOpen ? (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 z-40 bg-black/60 xl:hidden"
              onClick={() => setInspectorOpen(false)}
            />
            <motion.aside
              initial={reduceMotion ? false : { x: 330 }}
              animate={{ x: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { x: 330 }}
              transition={{ type: "spring", stiffness: 340, damping: 34 }}
              className="fixed inset-y-0 right-0 z-50 w-[320px] max-w-[90vw] border-l border-white/[0.08] shadow-2xl xl:hidden"
            >
              <ContextRail
                context={context}
                loading={contextLoading}
                onRefresh={() => void loadContext()}
                onClose={() => setInspectorOpen(false)}
              />
            </motion.aside>
          </>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
