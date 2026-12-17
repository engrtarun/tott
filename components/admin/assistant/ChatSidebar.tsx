"use client";

import { useMemo, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  Check,
  Cloud,
  CloudOff,
  HardDrive,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";

export type SidebarChat = {
  id: string;
  title: string;
  updatedAt: string;
  messageCount: number;
  pinned?: boolean;
  archived?: boolean;
  summaryPreview?: string;
};

export type SidebarSync = {
  mode: "checking" | "github" | "local";
  repo?: string;
  path?: string;
  branch?: string;
  reason?: string;
  publicWarning?: boolean;
  pending?: number;
};

type Props = {
  chats: SidebarChat[];
  activeId: string | null;
  sync: SidebarSync;
  refreshing?: boolean;
  onRefresh?: () => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onTogglePin: (id: string, pinned: boolean) => void;
  onToggleArchive: (id: string, archived: boolean) => void;
  onClose?: () => void;
};

type Filter = "chats" | "pinned" | "archived";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "chats", label: "Chats" },
  { id: "pinned", label: "Pinned" },
  { id: "archived", label: "Archived" },
];

function relativeTime(iso: string): string {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return "";
  const diff = Date.now() - time;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return "just now";
  if (diff < hour) return `${Math.floor(diff / minute)}m ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;
  if (diff < 7 * day) return `${Math.floor(diff / day)}d ago`;
  return new Date(time).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function IconAction({
  label,
  onClick,
  children,
  danger,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`rounded p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 ${
        danger
          ? "text-zinc-500 hover:bg-red-500/10 hover:text-red-300"
          : "text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200"
      }`}
    >
      {children}
    </button>
  );
}

export default function ChatSidebar({
  chats,
  activeId,
  sync,
  refreshing,
  onRefresh,
  onSelect,
  onNew,
  onDelete,
  onRename,
  onTogglePin,
  onToggleArchive,
  onClose,
}: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("chats");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");

  const counts = useMemo(
    () => ({
      chats: chats.filter((chat) => !chat.archived).length,
      pinned: chats.filter((chat) => !chat.archived && chat.pinned).length,
      archived: chats.filter((chat) => chat.archived).length,
    }),
    [chats],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = chats.filter((chat) => {
      if (filter === "archived") return Boolean(chat.archived);
      if (chat.archived) return false;
      if (filter === "pinned") return Boolean(chat.pinned);
      return true;
    });
    const sorted = [...list].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
    if (!needle) return sorted;
    return sorted.filter((chat) => {
      if (chat.title.toLowerCase().includes(needle)) return true;
      if ((chat.summaryPreview ?? "").toLowerCase().includes(needle)) return true;
      if (chat.id.toLowerCase().includes(needle)) return true;
      return false;
    });
  }, [chats, query, filter]);

  function startRename(chat: SidebarChat) {
    setRenamingId(chat.id);
    setDraftTitle(chat.title);
  }

  function commitRename() {
    if (!renamingId) return;
    const title = draftTitle.trim().slice(0, 80);
    if (title) onRename(renamingId, title);
    setRenamingId(null);
    setDraftTitle("");
  }

  const github = sync.mode === "github";
  const pending = sync.pending ?? 0;
  const storageLabel =
    sync.mode === "checking"
      ? "Checking chat storage…"
      : github
        ? `GitHub sync · ${sync.repo ?? "repo"}/${sync.path ?? "admin-chats"}`
        : "Local browser only";

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#0c0c0f]">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-3 py-3">
        <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-400">Chats</span>
        <div className="flex items-center gap-1">
          {onRefresh ? (
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              aria-label="Refresh chat list"
              title="Refresh chat list from GitHub"
              className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden />
            </button>
          ) : null}
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close chat list"
              className="rounded-md p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 lg:hidden"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      <div className="space-y-2 border-b border-white/[0.08] px-3 py-3">
        <button
          type="button"
          onClick={onNew}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#ff9800]/40 bg-[#ff9800]/10 px-3 py-2 text-xs font-semibold text-[#ff9800] transition-colors hover:bg-[#ff9800]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          New chat
        </button>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500"
            aria-hidden
          />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search title or summary…"
            aria-label="Search chats"
            className="w-full rounded-lg border border-white/[0.08] bg-white/[0.03] py-1.5 pl-8 pr-2.5 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-[#ff9800]/50 focus:outline-none"
          />
        </div>
        <div
          className="grid grid-cols-3 gap-1 rounded-lg border border-white/[0.06] bg-black/20 p-0.5"
          role="tablist"
          aria-label="Chat filters"
        >
          {FILTERS.map((entry) => {
            const selected = filter === entry.id;
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setFilter(entry.id)}
                className={`flex items-center justify-center gap-1 rounded-md px-1.5 py-1 font-mono text-[10px] uppercase tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 ${
                  selected
                    ? "bg-white/[0.08] text-zinc-100"
                    : "text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-300"
                }`}
              >
                {entry.label}
                <span className={selected ? "text-[#ff9800]" : "text-zinc-600"}>{counts[entry.id]}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {filtered.length === 0 ? (
          <div className="px-2 py-8 text-center">
            <MessageSquare className="mx-auto mb-2 h-5 w-5 text-zinc-700" aria-hidden />
            <p className="text-xs text-zinc-500">
              {query
                ? "No chat matches that search."
                : filter === "archived"
                  ? "No archived chats."
                  : filter === "pinned"
                    ? "No pinned chats yet."
                    : "No chats yet — start one below."}
            </p>
          </div>
        ) : (
          <ul className="space-y-0.5">
            {filtered.map((chat) => {
              const active = chat.id === activeId;
              const renaming = renamingId === chat.id;
              return (
                <li key={chat.id}>
                  {renaming ? (
                    <div className="flex items-center gap-1 rounded-lg border border-[#ff9800]/40 bg-white/[0.04] px-2 py-1.5">
                      <input
                        autoFocus
                        value={draftTitle}
                        onChange={(event) => setDraftTitle(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") commitRename();
                          if (event.key === "Escape") setRenamingId(null);
                        }}
                        aria-label="Chat title"
                        maxLength={80}
                        className="min-w-0 flex-1 bg-transparent text-xs text-zinc-100 focus:outline-none"
                      />
                      <IconAction label="Save title" onClick={commitRename}>
                        <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden />
                      </IconAction>
                      <IconAction label="Cancel rename" onClick={() => setRenamingId(null)}>
                        <X className="h-3.5 w-3.5" aria-hidden />
                      </IconAction>
                    </div>
                  ) : (
                    <div
                      className={`group relative flex items-center rounded-lg transition-colors ${
                        active ? "bg-white/[0.07]" : "hover:bg-white/[0.04]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelect(chat.id);
                          onClose?.();
                        }}
                        aria-current={active ? "true" : undefined}
                        title={chat.summaryPreview ? `Summary: ${chat.summaryPreview}` : chat.title}
                        className="flex min-w-0 flex-1 flex-col items-start px-2.5 py-2 pr-9 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
                      >
                        <span className="flex w-full min-w-0 items-center gap-1.5">
                          {chat.pinned ? (
                            <Pin className="h-2.5 w-2.5 shrink-0 text-[#ff9800]" aria-label="Pinned" />
                          ) : null}
                          {chat.archived ? (
                            <Archive className="h-2.5 w-2.5 shrink-0 text-zinc-500" aria-label="Archived" />
                          ) : null}
                          <span
                            className={`min-w-0 flex-1 truncate text-xs font-medium ${
                              active ? "text-zinc-100" : "text-zinc-300"
                            }`}
                          >
                            {chat.title || "New chat"}
                          </span>
                        </span>
                        <span className="mt-0.5 font-mono text-[10px] text-zinc-600">
                          {relativeTime(chat.updatedAt)} · {chat.messageCount} msg
                        </span>
                      </button>
                      <div
                        className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded-md border border-white/[0.07] bg-[#131317]/95 p-0.5 shadow-lg transition-opacity focus-within:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100"
                      >
                        <IconAction
                          label={chat.pinned ? `Unpin ${chat.title}` : `Pin ${chat.title}`}
                          onClick={() => onTogglePin(chat.id, !chat.pinned)}
                        >
                          {chat.pinned ? (
                            <PinOff className="h-3 w-3" aria-hidden />
                          ) : (
                            <Pin className="h-3 w-3" aria-hidden />
                          )}
                        </IconAction>
                        <IconAction label={`Rename ${chat.title}`} onClick={() => startRename(chat)}>
                          <Pencil className="h-3 w-3" aria-hidden />
                        </IconAction>
                        <IconAction
                          label={chat.archived ? `Restore ${chat.title}` : `Archive ${chat.title}`}
                          onClick={() => onToggleArchive(chat.id, !chat.archived)}
                        >
                          {chat.archived ? (
                            <ArchiveRestore className="h-3 w-3" aria-hidden />
                          ) : (
                            <Archive className="h-3 w-3" aria-hidden />
                          )}
                        </IconAction>
                        <IconAction
                          label={`Delete ${chat.title}`}
                          danger
                          onClick={() => {
                            if (
                              window.confirm(
                                `Delete chat "${chat.title}"? This removes it from GitHub sync and this browser.`,
                              )
                            ) {
                              onDelete(chat.id);
                            }
                          }}
                        >
                          <Trash2 className="h-3 w-3" aria-hidden />
                        </IconAction>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="border-t border-white/[0.08] px-3 py-2.5">
        <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-400">
          {github ? (
            <Cloud className="h-3 w-3 shrink-0 text-emerald-400" aria-hidden />
          ) : sync.mode === "local" ? (
            <HardDrive className="h-3 w-3 shrink-0 text-amber-400" aria-hidden />
          ) : (
            <CloudOff className="h-3 w-3 shrink-0 text-zinc-500" aria-hidden />
          )}
          <span className="truncate" title={storageLabel}>
            {storageLabel}
          </span>
        </div>
        {pending > 0 ? (
          <p className="mt-1 font-mono text-[10px] text-amber-300/90">
            {pending} chat{pending === 1 ? "" : "s"} saved locally — retrying sync…
          </p>
        ) : null}
        {sync.publicWarning ? (
          <p className="mt-1 text-[10px] leading-snug text-amber-300/90">
            Public repo: stored chats are readable by anyone with repo access.
          </p>
        ) : null}
        {!github && sync.reason ? (
          <p className="mt-1 text-[10px] leading-snug text-zinc-500">{sync.reason}</p>
        ) : null}
        {github && sync.branch ? (
          <p className="mt-1 font-mono text-[10px] text-zinc-600">branch · {sync.branch}</p>
        ) : null}
      </div>
    </div>
  );
}
