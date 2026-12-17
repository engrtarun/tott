"use client";

import { useMemo, useState } from "react";
import { Check, MessageSquare, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import type { AssistantChat } from "@/lib/admin-assistant/types";

type Props = {
  chats: AssistantChat[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onClose?: () => void;
};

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

export default function ChatSidebar({
  chats,
  activeId,
  onSelect,
  onNew,
  onDelete,
  onRename,
  onClose,
}: Props) {
  const [query, setQuery] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const sorted = [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (!needle) return sorted;
    return sorted.filter((chat) => {
      if (chat.title.toLowerCase().includes(needle)) return true;
      return chat.messages.some((message) => message.text.toLowerCase().includes(needle));
    });
  }, [chats, query]);

  function startRename(chat: AssistantChat) {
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

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#0c0c0f]">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-3 py-3">
        <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-400">Chats</span>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat list"
            className="rounded-md p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 lg:hidden"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>

      <div className="space-y-2 border-b border-white/[0.08] px-3 py-3">
        <button
          type="button"
          onClick={onNew}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#ff9800]/40 bg-[#ff9800]/10 px-3 py-2 text-xs font-semibold text-[#ff9800] transition-colors hover:bg-[#ff9800]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
        >
          <Plus className="h-3.5 w-3.5" />
          New chat
        </button>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search chats…"
            aria-label="Search chats"
            className="w-full rounded-lg border border-white/[0.08] bg-white/[0.03] py-1.5 pl-8 pr-2.5 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-[#ff9800]/50 focus:outline-none"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {filtered.length === 0 ? (
          <div className="px-2 py-6 text-center">
            <MessageSquare className="mx-auto mb-2 h-5 w-5 text-zinc-700" />
            <p className="text-xs text-zinc-500">
              {query ? "No chat matches that search." : "No chats yet."}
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
                      <button
                        type="button"
                        onClick={commitRename}
                        aria-label="Save title"
                        className="rounded p-1 text-emerald-400 hover:bg-white/[0.08]"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingId(null)}
                        aria-label="Cancel rename"
                        className="rounded p-1 text-zinc-500 hover:bg-white/[0.08]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div
                      className={`group flex items-center rounded-lg transition-colors ${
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
                        className="flex min-w-0 flex-1 flex-col items-start px-2.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
                      >
                        <span
                          className={`w-full truncate text-xs font-medium ${active ? "text-zinc-100" : "text-zinc-300"}`}
                        >
                          {chat.title || "New chat"}
                        </span>
                        <span className="mt-0.5 font-mono text-[10px] text-zinc-600">
                          {relativeTime(chat.updatedAt)} · {chat.messages.length} msg
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5 pr-1.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        <button
                          type="button"
                          onClick={() => startRename(chat)}
                          aria-label={`Rename ${chat.title}`}
                          className="rounded p-1 text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`Delete chat "${chat.title}"? This cannot be undone.`)) {
                              onDelete(chat.id);
                            }
                          }}
                          aria-label={`Delete ${chat.title}`}
                          className="rounded p-1 text-zinc-500 hover:bg-red-500/10 hover:text-red-300"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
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
        <p className="font-mono text-[10px] leading-relaxed text-zinc-600">
          Stored in this browser for now. GitHub sync under <span className="text-zinc-400">admin-chats/</span> lands
          in Phase 2.
        </p>
      </div>
    </div>
  );
}
