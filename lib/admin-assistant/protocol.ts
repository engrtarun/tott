// Pure protocol helpers for AdminAssistant (no runtime imports, unit-testable).
//
// The model is asked to answer with one JSON object:
//   { "reply": "...", "actions": [{ "tool": "...", "args": { ... } }], "title": "..." }
// Models occasionally wrap it in fences or prose, so parsing is deliberately
// tolerant: a reply without usable JSON is treated as prose with no actions.

export type ParsedAction = {
  tool: string;
  args: Record<string, unknown>;
};

export type NormalizedToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  /**
   * Opaque provider metadata to echo back with the call on later rounds.
   * Gemini 3 returns `{ google: { thought_signature } }` and rejects the
   * follow-up request when it is dropped.
   */
  extra_content?: Record<string, unknown>;
};

export function normalizeToolCalls(raw: unknown): NormalizedToolCall[] {
  if (!Array.isArray(raw)) return [];
  const calls: NormalizedToolCall[] = [];
  raw.forEach((entry, index) => {
    if (!entry || typeof entry !== "object") return;
    const record = entry as {
      id?: unknown;
      function?: { name?: unknown; arguments?: unknown };
      extra_content?: unknown;
    };
    const name = typeof record.function?.name === "string" ? record.function.name.trim() : "";
    if (!name) return;
    const rawArgs = record.function?.arguments;
    const args =
      typeof rawArgs === "string"
        ? rawArgs
        : rawArgs && typeof rawArgs === "object"
          ? JSON.stringify(rawArgs)
          : "{}";
    const extraContent =
      record.extra_content &&
      typeof record.extra_content === "object" &&
      !Array.isArray(record.extra_content) &&
      Object.keys(record.extra_content).length > 0
        ? (record.extra_content as Record<string, unknown>)
        : null;
    calls.push({
      id:
        typeof record.id === "string" && record.id
          ? record.id
          : `call_${index}_${Date.now().toString(36)}`,
      type: "function",
      function: { name, arguments: args || "{}" },
      ...(extraContent ? { extra_content: extraContent } : {}),
    });
  });
  return calls;
}

export type ParsedAssistantReply = {
  reply: string;
  actions: ParsedAction[];
  title?: string;
};

/** Find the first balanced JSON object in a model reply. */
export function extractJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return null;
}

export function parseAssistantReply(text: string): ParsedAssistantReply {
  const trimmed = text.trim();
  if (!trimmed) return { reply: "", actions: [] };

  const unfenced = trimmed.replace(/```(?:json)?/gi, "").replace(/```/g, "").trim();
  const candidate = extractJsonObject(unfenced);
  if (!candidate) return { reply: trimmed, actions: [] };

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    return { reply: trimmed, actions: [] };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { reply: trimmed, actions: [] };
  }

  const record = parsed as Record<string, unknown>;
  const reply = typeof record.reply === "string" ? record.reply.trim() : "";
  const title =
    typeof record.title === "string" && record.title.trim()
      ? record.title.trim().slice(0, 80)
      : undefined;

  const actions: ParsedAction[] = [];
  if (Array.isArray(record.actions)) {
    for (const entry of record.actions) {
      if (!entry || typeof entry !== "object") continue;
      const action = entry as { tool?: unknown; args?: unknown };
      if (typeof action.tool !== "string" || !action.tool.trim()) continue;
      const args =
        action.args && typeof action.args === "object" && !Array.isArray(action.args)
          ? (action.args as Record<string, unknown>)
          : {};
      actions.push({ tool: action.tool.trim(), args });
    }
  }

  // A reply that is only JSON but has no text and no actions is still useful
  // as prose when the model forgot the schema.
  if (!reply && actions.length === 0) {
    return { reply: trimmed, actions: [] };
  }
  return { reply, actions, ...(title ? { title } : {}) };
}

/** Deterministic fallback title from the first admin message. */
export function deriveTitle(message: string): string {
  const cleaned = message.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New chat";
  return cleaned.length > 48 ? `${cleaned.slice(0, 45).trim()}…` : cleaned;
}

/** Map an HTTP status + message into a short, UI-safe error class. */
export function errorClassFor(status: number, message: string): string {
  if (status === 401 || status === 403) return "auth";
  if (status === 404) return "unavailable";
  if (status === 429) return "rate_limit";
  if (status === 408 || /timeout|timed out|aborted/i.test(message)) return "timeout";
  if (status >= 500) return "upstream";
  if (/fetch failed|network|ECONN|ENOTFOUND|socket/i.test(message)) return "network";
  return "error";
}

/** Hide anything that looks like a credential before an error reaches the UI. */
export function redactSecrets(message: string): string {
  return message
    .replace(/\b(sk|gsk|ghp|github_pat)_[A-Za-z0-9_-]{10,}\b/g, "[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._-]{10,}/gi, "Bearer [redacted]")
    .slice(0, 500);
}
