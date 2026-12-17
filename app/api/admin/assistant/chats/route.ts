import {
  chatStoreStatus,
  isValidChatId,
  listChats,
  newChatId,
  saveChat,
  type ChatStoreStatus,
} from "@/lib/admin-assistant/chats";
import { normalizeChatForSave } from "@/lib/admin-assistant/chat-payload";
import {
  errorJson,
  json,
  rateLimited,
  readJsonBody,
  requireAdmin,
} from "@/lib/admin-assistant/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 6 * 1024 * 1024;

export async function GET(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  const includeArchived = url.searchParams.get("includeArchived") === "1";

  const status: ChatStoreStatus = await chatStoreStatus().catch(
    (): ChatStoreStatus => ({
      available: false,
      mode: "local",
      reason: "Could not reach GitHub chat storage.",
    }),
  );
  if (!status.available) {
    return json({
      storage: "local",
      chats: [],
      ...(status.repo ? { repo: status.repo } : {}),
      ...(status.path ? { path: status.path } : {}),
      ...(status.reason ? { reason: status.reason } : {}),
      ...(status.publicWarning ? { publicWarning: true } : {}),
    });
  }

  try {
    const metas = await listChats();
    const filtered = metas
      .filter((meta) => includeArchived || !meta.archived)
      .filter((meta) => {
        if (!query) return true;
        return (
          meta.title.toLowerCase().includes(query) ||
          (meta.summaryPreview ?? "").toLowerCase().includes(query)
        );
      });
    return json({
      storage: "github",
      chats: filtered,
      ...(status.repo ? { repo: status.repo } : {}),
      ...(status.path ? { path: status.path } : {}),
      ...(status.branch ? { branch: status.branch } : {}),
      ...(status.publicWarning ? { publicWarning: true } : {}),
    });
  } catch (error) {
    return json({
      storage: "local",
      chats: [],
      ...(status.repo ? { repo: status.repo } : {}),
      reason: `GitHub chat list failed: ${(error as Error).message}`.slice(0, 240),
    });
  }
}

export async function POST(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  if (rateLimited("admin-chats-write", 40)) {
    return errorJson("rate_limited", "Too many chat saves. Wait a minute and retry.", 429);
  }
  const parsed = await readJsonBody(request, MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const status: ChatStoreStatus = await chatStoreStatus().catch(
    (): ChatStoreStatus => ({
      available: false,
      mode: "local",
      reason: "Could not reach GitHub chat storage.",
    }),
  );
  if (!status.available) {
    return json({
      saved: false,
      storage: "local",
      ...(status.reason ? { reason: status.reason } : {}),
      ...(status.publicWarning ? { publicWarning: true } : {}),
    });
  }

  // Create a blank chat or save a full record.
  const now = new Date().toISOString();
  const bodyChatId = typeof body.chatId === "string" && isValidChatId(body.chatId) ? body.chatId : undefined;
  const rawChat: Record<string, unknown> =
    body.chat && typeof body.chat === "object"
      ? { ...(body.chat as Record<string, unknown>) }
      : {
          id: bodyChatId ?? newChatId(),
          title: typeof body.title === "string" ? body.title : "New chat",
          createdAt: now,
          updatedAt: now,
          messages: [],
        };
  const rawId = typeof rawChat.id === "string" ? rawChat.id : "";
  if (!isValidChatId(rawId)) rawChat.id = bodyChatId ?? newChatId();
  const chat = normalizeChatForSave(rawChat);
  if (!chat) return errorJson("invalid_chat", "Invalid chat payload or chat id", 400);

  try {
    const meta = await saveChat(chat);
    return json({
      saved: true,
      storage: "github",
      chat: meta,
      meta,
      ...(status.repo ? { repo: status.repo } : {}),
      ...(status.path ? { path: status.path } : {}),
      ...(status.publicWarning ? { publicWarning: true } : {}),
    });
  } catch (error) {
    return errorJson("chat_save_failed", "Could not save chat to GitHub", 502, (error as Error).message);
  }
}
