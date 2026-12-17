import {
  chatStoreStatus,
  deleteChat,
  isValidChatId,
  loadChat,
  patchChatMeta,
  type ChatStoreStatus,
} from "@/lib/admin-assistant/chats";
import {
  errorJson,
  json,
  rateLimited,
  readJsonBody,
  requireAdmin,
} from "@/lib/admin-assistant/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const { id } = await context.params;
  if (!isValidChatId(id)) return errorJson("invalid_chat", "Invalid chat id", 400);
  const status: ChatStoreStatus = await chatStoreStatus().catch(
    (): ChatStoreStatus => ({ available: false, mode: "local", reason: "GitHub chat storage unavailable" }),
  );
  if (!status.available) {
    return json({ chat: null, storage: "local", reason: status.reason ?? "GitHub chat storage unavailable" });
  }
  try {
    const chat = await loadChat(id);
    if (!chat) return errorJson("not_found", "Chat not found", 404);
    return json({ chat, storage: "github" });
  } catch (error) {
    return errorJson("chat_load_failed", "Could not load chat from GitHub", 502, (error as Error).message);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  if (rateLimited("admin-chats-patch", 60)) {
    return errorJson("rate_limited", "Too many chat updates. Wait a minute and retry.", 429);
  }
  const { id } = await context.params;
  if (!isValidChatId(id)) return errorJson("invalid_chat", "Invalid chat id", 400);
  const parsed = await readJsonBody(request, 16 * 1024);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const patch: { title?: string; pinned?: boolean; archived?: boolean; project?: string | null } = {};
  if (typeof body.title === "string" && body.title.trim()) patch.title = body.title.trim().slice(0, 120);
  if (typeof body.pinned === "boolean") patch.pinned = body.pinned;
  if (typeof body.archived === "boolean") patch.archived = body.archived;
  if (typeof body.project === "string") patch.project = body.project.trim().slice(0, 40) || null;
  else if (body.project === null) patch.project = null;
  if (Object.keys(patch).length === 0) {
    return errorJson("invalid_patch", "Provide title, pinned, archived or project", 400);
  }

  const status: ChatStoreStatus = await chatStoreStatus().catch(
    (): ChatStoreStatus => ({ available: false, mode: "local", reason: "GitHub chat storage unavailable" }),
  );
  if (!status.available) {
    return json({ saved: false, storage: "local", reason: status.reason ?? "GitHub chat storage unavailable" });
  }
  try {
    const meta = await patchChatMeta(id, patch);
    return json({ saved: true, storage: "github", meta });
  } catch (error) {
    const message = (error as Error).message;
    if (/not found/i.test(message)) return errorJson("not_found", "Chat not found", 404);
    return errorJson("chat_patch_failed", "Could not update chat metadata", 502, message);
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  if (rateLimited("admin-chats-delete", 20)) {
    return errorJson("rate_limited", "Too many deletes. Wait a minute and retry.", 429);
  }
  const { id } = await context.params;
  if (!isValidChatId(id)) return errorJson("invalid_chat", "Invalid chat id", 400);
  const status: ChatStoreStatus = await chatStoreStatus().catch(
    (): ChatStoreStatus => ({ available: false, mode: "local", reason: "GitHub chat storage unavailable" }),
  );
  if (!status.available) {
    return json({ ok: true, deleted: false, storage: "local", reason: status.reason ?? "GitHub chat storage unavailable" });
  }
  try {
    await deleteChat(id);
    return json({ ok: true, deleted: true, storage: "github" });
  } catch (error) {
    return errorJson("chat_delete_failed", "Could not delete chat from GitHub", 502, (error as Error).message);
  }
}
