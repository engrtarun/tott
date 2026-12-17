import { compactHistory } from "@/lib/admin-assistant/compact";
import { historyTokens } from "@/lib/admin-assistant/compact-rules";
import {
  errorJson,
  json,
  normalizeHistory,
  rateLimited,
  readJsonBody,
  requireAdmin,
} from "@/lib/admin-assistant/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 2 * 1024 * 1024;

export async function POST(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  if (rateLimited("admin-compact", 30)) {
    return errorJson("rate_limited", "Too many compact requests. Wait a minute and retry.", 429);
  }
  const parsed = await readJsonBody(request, MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const history = normalizeHistory(body.history ?? body.messages);
  if (history.length === 0) {
    return errorJson("invalid_history", "No chat history to compact", 400);
  }
  const previousSummary =
    typeof body.summary === "string" ? body.summary.trim().slice(0, 6000) : undefined;
  const alreadyCovered =
    typeof body.summaryCoveredCount === "number" && Number.isFinite(body.summaryCoveredCount)
      ? Math.max(0, Math.min(history.length, Math.floor(body.summaryCoveredCount)))
      : 0;

  try {
    const result = await compactHistory({
      history,
      ...(previousSummary ? { previousSummary } : {}),
      alreadyCovered,
    });
    return json({
      summary: result.summary,
      coveredCount: result.coveredCount,
      compactedMessages: result.compactedMessages,
      degraded: result.degraded,
      ...(result.provider ? { provider: result.provider } : {}),
      ...(result.model ? { model: result.model } : {}),
      ...(result.error ? { error: result.error } : {}),
      estimatedTokens: historyTokens(history.slice(result.coveredCount)),
    });
  } catch (error) {
    console.error("AdminAssistant compact error:", (error as Error).message);
    return errorJson("compact_failed", "Could not compact this chat", 500);
  }
}
