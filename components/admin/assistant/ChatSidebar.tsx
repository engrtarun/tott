"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import {
  Archive,
  ArchiveRestore,
  Braces,
  Check,
  CheckSquare,
  ChevronRight,
  Cloud,
  CloudOff,
  Copy,
  Download,
  FileText,
  FileType,
  Flag,
  Folder,
  FolderInput,
  HardDrive,
  ListChecks,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Square,
  Trash2,
  X,
} from "lucide-react";
import BrandMark from "./BrandMark";

export type DownloadFormat = "md" | "json" | "txt";

export type SidebarChat = {
  id: string;
  title: string;
  updatedAt: string;
  messageCount: number;
  pinned?: boolean;
  archived?: boolean;
  summaryPreview?: string;
  project?: string;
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
  projects?: readonly string[];
  reportedIds?: string[];
  onRefresh?: () => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onTogglePin: (id: string, pinned: boolean) => void;
  onToggleArchive: (id: string, archived: boolean) => void;
  onClone: (id: string) => void;
  onShare: (id: string) => void;
  onDownload: (id: string, format: DownloadFormat) => void;
  onMoveToProject: (id: string, project: string | null) => void;
  onReport: (id: string) => void;
  onBulkArchive: (ids: string[], archived: boolean) => void;
  onBulkDelete: (ids: string[]) => void;
  onBulkDownload: (ids: string[], format: DownloadFormat) => void;
  onBulkMove: (ids: string[], project: string | null) => void;
  onClose?: () => void;
};

type Filter = "chats" | "pinned" | "archived";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "chats", label: "Chats" },
  { id: "pinned", label: "Pinned" },
  { id: "archived", label: "Archived" },
];

const DEFAULT_PROJECTS = ["ToTT Site", "Trailers", "Catalogue", "Link Health", "Infra"] as const;
const MENU_WIDTH = 228;
const SUBMENU_WIDTH = 188;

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
  children: ReactNode;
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

type MenuAnchor = { left: number; right: number; top: number; bottom: number };

function walkMenuItems(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>('[role="menuitem"]')).filter(
    (element) =>
      element.offsetParent !== null && element.getAttribute("aria-disabled") !== "true",
  );
}

function handleMenuKeys(
  event: ReactKeyboardEvent<HTMLDivElement>,
  container: HTMLElement | null,
): void {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const items = walkMenuItems(container);
  if (items.length === 0) return;
  event.preventDefault();
  const index = items.indexOf(document.activeElement as HTMLElement);
  if (index < 0) {
    items[event.key === "ArrowUp" || event.key === "End" ? items.length - 1 : 0]?.focus();
    return;
  }
  if (event.key === "ArrowDown") items[(index + 1) % items.length]?.focus();
  else if (event.key === "ArrowUp") items[(index - 1 + items.length) % items.length]?.focus();
  else if (event.key === "Home") items[0]?.focus();
  else items[items.length - 1]?.focus();
}

function MenuRow({
  icon,
  label,
  onClick,
  danger,
  submenuOpen,
  trailing,
  itemRef,
  submenuItem,
}: {
  icon: ReactNode;
  label: string;
  onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  danger?: boolean;
  submenuOpen?: boolean;
  trailing?: ReactNode;
  itemRef?: React.Ref<HTMLButtonElement>;
  submenuItem?: boolean;
}) {
  return (
    <button
      ref={itemRef}
      type="button"
      role="menuitem"
      {...(submenuOpen !== undefined
        ? { "aria-haspopup": "menu", "aria-expanded": submenuOpen }
        : {})}
      {...(submenuItem ? { "data-submenu-item": "true" } : {})}
      onClick={onClick}
      className={`group/row flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[12.5px] leading-5 transition-colors focus-visible:bg-white/[0.08] focus-visible:outline-none ${
        danger
          ? "text-red-400 hover:bg-red-500/[0.12] hover:text-red-300 focus-visible:text-red-300"
          : "text-zinc-200 hover:bg-white/[0.07] hover:text-white"
      }`}
    >
      <span
        className={`flex h-4 w-4 shrink-0 items-center justify-center [&>svg]:h-4 [&>svg]:w-4 ${
          danger ? "text-red-400" : "text-zinc-400 group-hover/row:text-zinc-200"
        }`}
        aria-hidden
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {submenuOpen !== undefined ? (
        <ChevronRight
          className={`ml-auto h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform ${
            submenuOpen ? "rotate-90 text-zinc-300" : ""
          }`}
          aria-hidden
        />
      ) : null}
      {trailing}
    </button>
  );
}

type ChatMenuProps = {
  chat: SidebarChat;
  anchor: MenuAnchor;
  projects: readonly string[];
  reported: boolean;
  onClose: () => void;
  onPin: () => void;
  onRename: () => void;
  onClone: () => void;
  onArchive: () => void;
  onShare: () => void;
  onSelect: () => void;
  onDownload: (format: DownloadFormat) => void;
  onMove: (project: string | null) => void;
  onDelete: () => void;
  onReport: () => void;
};

type SubmenuKind = "download" | "project";

function ChatMenu({
  chat,
  anchor,
  projects,
  reported,
  onClose,
  onPin,
  onRename,
  onClone,
  onArchive,
  onShare,
  onSelect,
  onDownload,
  onMove,
  onDelete,
  onReport,
}: ChatMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<{
    left: number;
    top: number;
    side: "right" | "left" | "inline";
    placement: "down" | "up";
  } | null>(null);
  const [submenu, setSubmenu] = useState<{ kind: SubmenuKind; top: number } | null>(null);

  useLayoutEffect(() => {
    const element = menuRef.current;
    if (!element) return;
    const height = Math.min(element.offsetHeight, window.innerHeight - 16);
    let left = anchor.right - MENU_WIDTH;
    left = Math.max(8, Math.min(left, window.innerWidth - MENU_WIDTH - 8));
    let top = anchor.bottom + 6;
    let placement: "down" | "up" = "down";
    if (top + height > window.innerHeight - 8) {
      top = Math.max(8, anchor.top - height - 6);
      placement = "up";
    }
    let side: "right" | "left" | "inline" = "inline";
    if (window.innerWidth >= 560) {
      if (left + MENU_WIDTH + 6 + SUBMENU_WIDTH <= window.innerWidth - 8) side = "right";
      else if (left - 6 - SUBMENU_WIDTH >= 8) side = "left";
    }
    setLayout({ left, top, side, placement });
  }, [anchor, submenu?.kind]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target) || subRef.current?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    const onResize = () => onClose();
    const onScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && (menuRef.current?.contains(target) || subRef.current?.contains(target))) {
        return;
      }
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [onClose]);

  useEffect(() => {
    if (!layout) return;
    const first = menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]');
    first?.focus({ preventScroll: true });
  }, [layout]);

  const submenuKind = submenu?.kind;
  useEffect(() => {
    if (!submenuKind) return;
    const root = layout?.side === "inline" ? menuRef.current : subRef.current;
    const first = root?.querySelector<HTMLElement>("[data-submenu-item]");
    first?.focus({ preventScroll: true });
  }, [submenuKind, layout?.side]);

  function toggleSubmenu(kind: SubmenuKind, event: ReactMouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    setSubmenu((current) => (current?.kind === kind ? null : { kind, top: rect.top - 6 }));
  }

  const inline = layout?.side === "inline";
  const downloadOpen = submenu?.kind === "download";
  const projectOpen = submenu?.kind === "project";
  const side = layout?.side ?? "inline";
  const viewportHeight = typeof window !== "undefined" ? window.innerHeight : 800;
  const flyoutEstimate = submenu?.kind === "download" ? 148 : 16 + (projects.length + 1) * 34;
  const flyoutTop = submenu
    ? Math.min(Math.max(8, submenu.top), Math.max(8, viewportHeight - flyoutEstimate - 8))
    : 8;

  const submenuItems = submenu ? (
    <>
      {submenu.kind === "download" ? (
        <>
          <MenuRow
            submenuItem
            icon={<FileText aria-hidden />}
            label="Markdown (.md)"
            onClick={() => {
              onDownload("md");
              onClose();
            }}
          />
          <MenuRow
            submenuItem
            icon={<Braces aria-hidden />}
            label="JSON (.json)"
            onClick={() => {
              onDownload("json");
              onClose();
            }}
          />
          <MenuRow
            submenuItem
            icon={<FileType aria-hidden />}
            label="Plain text (.txt)"
            onClick={() => {
              onDownload("txt");
              onClose();
            }}
          />
        </>
      ) : (
        <>
          {projects.map((project) => {
            const current = chat.project === project;
            return (
              <MenuRow
                key={project}
                submenuItem
                icon={<Folder aria-hidden />}
                label={project}
                trailing={
                  current ? (
                    <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-[#ffb74d]" aria-hidden />
                  ) : undefined
                }
                onClick={() => {
                  onMove(project);
                  onClose();
                }}
              />
            );
          })}
          <div className="my-1 h-px bg-white/[0.06]" role="separator" />
          <MenuRow
            submenuItem
            icon={<X aria-hidden />}
            label="No project"
            onClick={() => {
              onMove(null);
              onClose();
            }}
          />
        </>
      )}
    </>
  ) : null;

  return (
    <>
      <motion.div
        ref={menuRef}
        role="menu"
        aria-label={`Actions for ${chat.title}`}
        initial={{ opacity: 0, scale: 0.95, y: -4, rotateX: -7 }}
        animate={{ opacity: 1, scale: 1, y: 0, rotateX: 0 }}
        transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
        onKeyDown={(event) => handleMenuKeys(event, menuRef.current)}
        style={{
          position: "fixed",
          zIndex: 90,
          left: layout?.left ?? anchor.right - MENU_WIDTH,
          top: layout?.top ?? anchor.bottom + 6,
          width: MENU_WIDTH,
          visibility: layout ? "visible" : "hidden",
          transformPerspective: 800,
          transformOrigin: layout?.placement === "up" ? "bottom right" : "top right",
        }}
        className="max-h-[min(72vh,520px)] overflow-y-auto rounded-2xl border border-white/[0.09] bg-[#1c1c20]/95 p-1.5 text-zinc-200 shadow-[0_24px_64px_-16px_rgba(0,0,0,0.9)] ring-1 ring-black/50 backdrop-blur-xl"
      >
        <MenuRow
          icon={chat.pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
          label={chat.pinned ? "Unpin" : "Pin"}
          onClick={() => {
            onPin();
            onClose();
          }}
        />
        <MenuRow
          icon={<Pencil aria-hidden />}
          label="Rename"
          onClick={() => {
            onRename();
            onClose();
          }}
        />
        <MenuRow
          icon={<Copy aria-hidden />}
          label="Clone"
          onClick={() => {
            onClone();
            onClose();
          }}
        />
        <MenuRow
          icon={chat.archived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
          label={chat.archived ? "Restore" : "Archive"}
          onClick={() => {
            onArchive();
            onClose();
          }}
        />
        <div className="my-1 h-px bg-white/[0.06]" role="separator" />
        <MenuRow
          icon={<Share2 aria-hidden />}
          label="Share"
          onClick={() => {
            onShare();
            onClose();
          }}
        />
        <MenuRow
          icon={<ListChecks aria-hidden />}
          label="Select"
          onClick={() => {
            onSelect();
            onClose();
          }}
        />
        <div className="my-1 h-px bg-white/[0.06]" role="separator" />
        <MenuRow
          icon={<Download aria-hidden />}
          label="Download"
          submenuOpen={downloadOpen}
          onClick={(event) => toggleSubmenu("download", event)}
        />
        <MenuRow
          icon={<FolderInput aria-hidden />}
          label="Move to Project"
          submenuOpen={projectOpen}
          onClick={(event) => toggleSubmenu("project", event)}
        />
        {inline && submenu ? (
          <div
            className="ml-4 mt-0.5 space-y-0.5 border-l border-white/[0.08] pl-1.5"
            role="group"
            aria-label={submenu.kind === "download" ? "Download format" : "Projects"}
          >
            {submenuItems}
          </div>
        ) : null}
        <div className="my-1 h-px bg-white/[0.06]" role="separator" />
        <MenuRow
          icon={<Trash2 aria-hidden />}
          label="Delete"
          danger
          onClick={() => {
            onDelete();
            onClose();
          }}
        />
        <div className="my-1 h-px bg-white/[0.06]" role="separator" />
        <MenuRow
          icon={<Flag aria-hidden />}
          label={reported ? "Reported" : "Report Content"}
          trailing={
            reported ? (
              <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-red-300/70" aria-hidden />
            ) : undefined
          }
          onClick={() => {
            onReport();
            onClose();
          }}
        />
      </motion.div>

      {submenu && !inline ? (
        <motion.div
          ref={subRef}
          role="menu"
          aria-label={submenu.kind === "download" ? "Download format" : "Projects"}
          initial={{ opacity: 0, scale: 0.96, x: side === "right" ? -4 : 4 }}
          animate={{ opacity: 1, scale: 1, x: 0 }}
          transition={{ duration: 0.12, ease: "easeOut" }}
          onKeyDown={(event) => handleMenuKeys(event, subRef.current)}
          style={{
            position: "fixed",
            zIndex: 91,
            left:
              side === "right"
                ? (layout?.left ?? 0) + MENU_WIDTH + 6
                : (layout?.left ?? 0) - SUBMENU_WIDTH - 6,
            top: flyoutTop,
            width: SUBMENU_WIDTH,
          }}
          className="max-h-[60vh] overflow-y-auto rounded-xl border border-white/[0.09] bg-[#1c1c20]/95 p-1.5 text-zinc-200 shadow-[0_20px_50px_-14px_rgba(0,0,0,0.9)] ring-1 ring-black/50 backdrop-blur-xl"
        >
          {submenuItems}
        </motion.div>
      ) : null}
    </>
  );
}

function ConfirmDialog({
  title,
  description,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.12 }}
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onCancel}
        aria-hidden
      />
      <motion.div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        className="relative w-full max-w-sm rounded-2xl border border-white/[0.1] bg-[#141417] p-5 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-red-500/25 bg-red-500/10 text-red-300">
            <Trash2 className="h-4 w-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 id={titleId} className="text-[14px] font-semibold tracking-tight text-zinc-100">
              {title}
            </h2>
            <p id={descriptionId} className="mt-1 text-[12px] leading-relaxed text-zinc-400">
              {description}
            </p>
          </div>
        </div>
        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[12px] font-medium text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-lg bg-red-500/90 px-3 py-1.5 text-[12px] font-semibold text-white transition-colors hover:bg-red-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300/70"
          >
            {confirmLabel}
          </button>
        </div>
      </motion.div>
    </div>
  );
}

export default function ChatSidebar({
  chats,
  activeId,
  sync,
  refreshing,
  projects = DEFAULT_PROJECTS,
  reportedIds,
  onRefresh,
  onSelect,
  onNew,
  onDelete,
  onRename,
  onTogglePin,
  onToggleArchive,
  onClone,
  onShare,
  onDownload,
  onMoveToProject,
  onReport,
  onBulkArchive,
  onBulkDelete,
  onBulkDownload,
  onBulkMove,
  onClose,
}: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("chats");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [menu, setMenu] = useState<{ chat: SidebarChat; anchor: MenuAnchor } | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirm, setConfirm] = useState<{ ids: string[]; bulk: boolean } | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  const reportedSet = useMemo(() => new Set(reportedIds ?? []), [reportedIds]);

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
      if ((chat.project ?? "").toLowerCase().includes(needle)) return true;
      if (chat.id.toLowerCase().includes(needle)) return true;
      return false;
    });
  }, [chats, query, filter]);

  const validSelectedIds = useMemo(() => {
    if (selectedIds.size === 0) return selectedIds;
    const existing = new Set(chats.map((chat) => chat.id));
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (existing.has(id)) next.add(id);
    }
    return next;
  }, [chats, selectedIds]);

  useEffect(() => {
    if (!selectMode) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !menu && !confirm) {
        setSelectMode(false);
        setSelectedIds(new Set());
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [selectMode, menu, confirm]);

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

  const closeMenu = useCallback(() => {
    const trigger = triggerRef.current;
    triggerRef.current = null;
    setMenu(null);
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  }, []);

  function openMenu(chat: SidebarChat, event: ReactMouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (menu?.chat.id === chat.id) {
      closeMenu();
      return;
    }
    triggerRef.current = event.currentTarget;
    const rect = event.currentTarget.getBoundingClientRect();
    setMenu({
      chat,
      anchor: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
    });
  }

  function enterSelectMode(chatId: string) {
    setSelectMode(true);
    setSelectedIds(new Set([chatId]));
  }

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedIds(new Set());
  }

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const visibleIds = useMemo(() => filtered.map((chat) => chat.id), [filtered]);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => validSelectedIds.has(id));
  const selectedCount = validSelectedIds.size;

  function toggleSelectAllVisible() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) next.add(id);
      }
      return next;
    });
  }

  const github = sync.mode === "github";
  const pending = sync.pending ?? 0;
  const storageLabel =
    sync.mode === "checking"
      ? "Checking chat storage…"
      : github
        ? `GitHub sync · ${sync.repo ?? "repo"}/${sync.path ?? "admin-chats"}`
        : "Local browser only";

  const confirmDialog = confirm ? (
    <ConfirmDialog
      title={confirm.bulk ? `Delete ${confirm.ids.length} chats?` : "Delete this chat?"}
      description={
        confirm.bulk
          ? "These chats will be removed from GitHub sync and this browser. This cannot be undone."
          : "This removes the chat from GitHub sync and this browser. This cannot be undone."
      }
      confirmLabel={confirm.bulk ? `Delete ${confirm.ids.length}` : "Delete"}
      onCancel={() => setConfirm(null)}
      onConfirm={() => {
        const { ids, bulk } = confirm;
        setConfirm(null);
        if (bulk) {
          onBulkDelete(ids);
          exitSelectMode();
        } else if (ids[0]) {
          onDelete(ids[0]);
        }
      }}
    />
  ) : null;

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#0b0b0d]">
      <div className="flex items-center justify-between gap-2 px-3 pb-2 pt-3">
        <span className="group flex min-w-0 items-center gap-2">
          <BrandMark className="h-4 w-4 shrink-0 text-[#ff9800] transition-transform duration-500 group-hover:rotate-[30deg]" />
          <span className="truncate text-[13.5px] font-semibold tracking-tight text-zinc-100">
            AdminAssistant
          </span>
        </span>
        <div className="flex items-center gap-0.5">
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

      <div className="space-y-2 px-2.5 pb-2.5 pt-1">
        <button
          type="button"
          onClick={() => {
            if (selectMode) exitSelectMode();
            onNew();
          }}
          className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[13px] text-zinc-200 transition-colors hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
        >
          <Plus className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden />
          New chat
        </button>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-600"
            aria-hidden
          />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search chats…"
            aria-label="Search chats"
            className="w-full rounded-lg border border-white/[0.05] bg-white/[0.02] py-1.5 pl-8 pr-2.5 text-[12px] text-zinc-200 placeholder:text-zinc-600 focus:border-white/[0.14] focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-0.5 px-0.5" role="tablist" aria-label="Chat filters">
          {FILTERS.map((entry) => {
            const selected = filter === entry.id;
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setFilter(entry.id)}
                className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 ${
                  selected
                    ? "bg-white/[0.06] text-zinc-100"
                    : "text-zinc-500 hover:bg-white/[0.03] hover:text-zinc-300"
                }`}
              >
                {entry.label}
                <span className={selected ? "text-zinc-400" : "text-zinc-600"}>{counts[entry.id]}</span>
              </button>
            );
          })}
        </div>
      </div>

      {selectMode ? (
        <div className="mx-2.5 mb-2 rounded-xl border border-[#ff9800]/25 bg-[#ff9800]/[0.05] p-2">
          <div className="flex items-center justify-between gap-2 px-1 pb-1.5">
            <span className="text-[11.5px] font-medium text-zinc-200">
              {selectedCount} selected
            </span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={toggleSelectAllVisible}
                disabled={visibleIds.length === 0}
                className="rounded-md px-1.5 py-0.5 text-[10.5px] text-zinc-300 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:opacity-40"
              >
                {allVisibleSelected ? "Clear all" : "Select all"}
              </button>
              <button
                type="button"
                onClick={exitSelectMode}
                aria-label="Exit selection mode"
                className="rounded-md p-1 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={() => {
                onBulkArchive(Array.from(validSelectedIds), true);
                exitSelectMode();
              }}
              className="inline-flex items-center gap-1 rounded-md border border-white/[0.07] bg-white/[0.03] px-1.5 py-1 text-[10.5px] text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Archive className="h-3 w-3" aria-hidden />
              Archive
            </button>
            <select
              aria-label="Move selected chats to project"
              value=""
              disabled={selectedCount === 0}
              onChange={(event) => {
                const value = event.target.value;
                if (!value) return;
                const project = value === "__none__" ? null : value;
                onBulkMove(Array.from(validSelectedIds), project);
                exitSelectMode();
              }}
              className="rounded-md border border-white/[0.07] bg-[#17171a] px-1.5 py-1 text-[10.5px] text-zinc-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <option value="">Move to…</option>
              {projects.map((project) => (
                <option key={project} value={project}>
                  {project}
                </option>
              ))}
              <option value="__none__">No project</option>
            </select>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={() => onBulkDownload(Array.from(validSelectedIds), "md")}
              title="Download selected as Markdown"
              className="inline-flex items-center gap-1 rounded-md border border-white/[0.07] bg-white/[0.03] px-1.5 py-1 text-[10.5px] text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Download className="h-3 w-3" aria-hidden />
              MD
            </button>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={() => onBulkDownload(Array.from(validSelectedIds), "json")}
              title="Download selected as JSON"
              className="rounded-md border border-white/[0.07] bg-white/[0.03] px-1.5 py-1 text-[10.5px] text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:cursor-not-allowed disabled:opacity-40"
            >
              JSON
            </button>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={() =>
                setConfirm({ ids: Array.from(validSelectedIds), bulk: true })
              }
              className="ml-auto inline-flex items-center gap-1 rounded-md border border-red-500/25 bg-red-500/[0.08] px-1.5 py-1 text-[10.5px] text-red-300 transition-colors hover:bg-red-500/[0.16] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/60 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" aria-hidden />
              Delete
            </button>
          </div>
        </div>
      ) : null}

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
              const selected = validSelectedIds.has(chat.id);
              const menuOpen = menu?.chat.id === chat.id;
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
                        selected && selectMode
                          ? "bg-[#ff9800]/[0.07] ring-1 ring-inset ring-[#ff9800]/25"
                          : active
                            ? "bg-white/[0.06]"
                            : "hover:bg-white/[0.04]"
                      }`}
                    >
                      {selectMode ? (
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={selected}
                          aria-label={`Select ${chat.title}`}
                          onClick={() => toggleSelected(chat.id)}
                          className="ml-1.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
                        >
                          {selected ? (
                            <CheckSquare className="h-3.5 w-3.5 text-[#ffb74d]" aria-hidden />
                          ) : (
                            <Square className="h-3.5 w-3.5 text-zinc-600" aria-hidden />
                          )}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          if (selectMode) {
                            toggleSelected(chat.id);
                            return;
                          }
                          onSelect(chat.id);
                          onClose?.();
                        }}
                        aria-current={active && !selectMode ? "true" : undefined}
                        title={chat.summaryPreview ? `Summary: ${chat.summaryPreview}` : chat.title}
                        className={`flex min-w-0 flex-1 flex-col items-start py-2 pl-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 ${
                          selectMode ? "pr-2" : "pr-9"
                        }`}
                      >
                        <span className="flex w-full min-w-0 items-center gap-1.5">
                          {chat.pinned ? (
                            <Pin className="h-2.5 w-2.5 shrink-0 text-zinc-500" aria-label="Pinned" />
                          ) : null}
                          {chat.archived ? (
                            <Archive
                              className="h-2.5 w-2.5 shrink-0 text-zinc-500"
                              aria-label="Archived"
                            />
                          ) : null}
                          <span
                            className={`min-w-0 flex-1 truncate text-[13px] ${
                              active ? "text-zinc-100" : "text-zinc-300"
                            }`}
                          >
                            {chat.title || "New chat"}
                          </span>
                        </span>
                        <span className="mt-0.5 flex w-full min-w-0 items-center gap-1.5 text-[10.5px] text-zinc-600">
                          <span className="truncate">
                            {relativeTime(chat.updatedAt)} · {chat.messageCount} msg
                          </span>
                          {chat.project ? (
                            <span
                              className="ml-auto inline-flex max-w-[46%] shrink-0 items-center gap-0.5 rounded bg-[#ff9800]/[0.08] px-1 py-px text-[9.5px] text-[#ffb74d]/90"
                              title={`Project: ${chat.project}`}
                            >
                              <Folder className="h-2.5 w-2.5 shrink-0" aria-hidden />
                              <span className="truncate">{chat.project}</span>
                            </span>
                          ) : null}
                          {reportedSet.has(chat.id) ? (
                            <Flag
                              className={`${chat.project ? "" : "ml-auto"} h-2.5 w-2.5 shrink-0 text-red-300/70`}
                              aria-label="Reported for review"
                            />
                          ) : null}
                        </span>
                      </button>
                      {!selectMode ? (
                        <button
                          type="button"
                          onClick={(event) => openMenu(chat, event)}
                          aria-label={`Chat actions for ${chat.title}`}
                          aria-haspopup="menu"
                          aria-expanded={menuOpen}
                          title="More actions"
                          className={`absolute right-1 top-1/2 -translate-y-1/2 rounded-md p-1.5 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 ${
                            menuOpen
                              ? "bg-white/[0.08] text-zinc-100 opacity-100"
                              : "text-zinc-500 hover:bg-white/[0.07] hover:text-zinc-200"
                          } ${
                            active || menuOpen
                              ? "opacity-100"
                              : "opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100"
                          }`}
                        >
                          <MoreHorizontal className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      ) : null}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="border-t border-white/[0.05] px-3 py-2.5">
        <div className="flex items-center gap-1.5 text-[10.5px] text-zinc-500">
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

      {menu && typeof document !== "undefined"
        ? createPortal(
            <ChatMenu
              key={`${menu.chat.id}-${menu.chat.pinned ? "p" : "n"}-${menu.anchor.top}`}
              chat={menu.chat}
              anchor={menu.anchor}
              projects={projects}
              reported={reportedSet.has(menu.chat.id)}
              onClose={closeMenu}
              onPin={() => onTogglePin(menu.chat.id, !menu.chat.pinned)}
              onRename={() => startRename(menu.chat)}
              onClone={() => onClone(menu.chat.id)}
              onArchive={() => onToggleArchive(menu.chat.id, !menu.chat.archived)}
              onShare={() => onShare(menu.chat.id)}
              onSelect={() => enterSelectMode(menu.chat.id)}
              onDownload={(format) => onDownload(menu.chat.id, format)}
              onMove={(project) => onMoveToProject(menu.chat.id, project)}
              onDelete={() => setConfirm({ ids: [menu.chat.id], bulk: false })}
              onReport={() => onReport(menu.chat.id)}
            />,
            document.body,
          )
        : null}

      {confirmDialog && typeof document !== "undefined"
        ? createPortal(confirmDialog, document.body)
        : null}
    </div>
  );
}
