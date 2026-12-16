import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import {
  formatIstDateTime,
  nextDropAt,
  normalizeUpcomingSettings,
  type UpcomingState,
} from "@/lib/upcoming-schedule";
import {
  loadUpcomingState,
  saveUpcomingState,
  upcomingCatalogPersists,
  upcomingStorageKind,
  withUpcomingLock,
} from "@/lib/upcoming-store";
import { publishDueUpcoming, publishQueueItemNow } from "@/lib/upcoming-publish";
import { resolveGroqFirstProvider } from "@/lib/settings-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
}

/** Admin status payload for /admin/releases. */
export async function GET(request: Request) {
  if (!isAdminRequest(request)) return unauthorized();

  const storage = upcomingStorageKind();
  if (storage === "unavailable") {
    return NextResponse.json(
      {
        ok: true,
        storage,
        writable: false,
        catalogPersists: false,
        error:
          "No writable storage. Next on ToTT needs MONGODB_URI or GITHUB_TOKEN + GITHUB_REPO to save its queue.",
        settings: normalizeUpcomingSettings(null),
        items: [],
        runs: [],
        nextDropAt: nextDropAt(Date.now(), 8).toISOString(),
        serverNow: new Date().toISOString(),
        provider: { available: false },
      },
      { headers: NO_STORE },
    );
  }

  try {
    const state = await loadUpcomingState();
    const resolved = await resolveGroqFirstProvider().catch(() => null);
    return NextResponse.json(
      {
        ok: true,
        storage,
        writable: true,
        catalogPersists: upcomingCatalogPersists(),
        storageNote:
          storage === "mongodb"
            ? "MongoDB: queue + published movies in tott_movies.movies"
            : storage === "github"
              ? "GitHub JSON state (published queue rows are the catalog)"
              : "Local development file (.data/upcoming-queue.json)",
        serverNow: new Date().toISOString(),
        nextDropAt: nextDropAt(Date.now(), state.settings.dropHourIst).toISOString(),
        settings: state.settings,
        items: state.items,
        runs: state.runs,
        updatedAt: state.updatedAt,
        provider: resolved
          ? {
              available: true,
              provider: resolved.provider,
              model: resolved.model,
              source: resolved.source,
            }
          : {
              available: false,
              note: "No AI provider key is configured. Add a Groq key in Settings or set GROQ_API_KEY.",
            },
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message },
      { status: 500, headers: NO_STORE },
    );
  }
}

type MutationValue = {
  error?: string;
  status?: number;
  [key: string]: unknown;
};

async function mutateState<T extends MutationValue>(
  message: string,
  mutate: (state: UpcomingState) => { next?: UpcomingState; value: T },
): Promise<
  | { status: "ok"; value: T; state: UpcomingState }
  | { status: "locked" }
  | { status: "error"; error: string; value?: T }
> {
  const owner = `manage-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    const result = await withUpcomingLock(
      owner,
      async () => {
        const state = await loadUpcomingState();
        const outcome = mutate(state);
        if (outcome.next) {
          const saved = await saveUpcomingState(outcome.next, message);
          return { status: "ok" as const, value: outcome.value, state: saved };
        }
        return { status: "ok" as const, value: outcome.value, state };
      },
      60_000,
    );
    return result ?? { status: "locked" };
  } catch (error) {
    return { status: "error", error: (error as Error).message };
  }
}

export async function POST(request: Request) {
  if (!isAdminRequest(request)) return unauthorized();

  let body: Record<string, unknown>;
  try {
    const parsed = (await request.json()) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400, headers: NO_STORE });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400, headers: NO_STORE });
  }

  if (upcomingStorageKind() === "unavailable") {
    return NextResponse.json(
      {
        error:
          "No writable storage. Next on ToTT needs MONGODB_URI or GITHUB_TOKEN + GITHUB_REPO to save its queue.",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  const action = typeof body.action === "string" ? body.action : "";
  const id = typeof body.id === "string" ? body.id.trim() : "";

  try {
    if (action === "settings") {
      const outcome = await mutateState("chore(upcoming): update Next on ToTT settings", (state) => {
        const settings = normalizeUpcomingSettings(body.settings);
        return {
          next: { ...state, settings },
          value: {
            settings,
            nextDropAt: nextDropAt(Date.now(), settings.dropHourIst).toISOString(),
            nextDropLabel: formatIstDateTime(nextDropAt(Date.now(), settings.dropHourIst)),
          },
        };
      });
      if (outcome.status === "locked") {
        return NextResponse.json(
          { error: "Another queue job is running. Try again shortly." },
          { status: 409, headers: NO_STORE },
        );
      }
      if (outcome.status === "error") {
        return NextResponse.json({ error: outcome.error }, { status: 500, headers: NO_STORE });
      }
      return NextResponse.json({ ok: true, ...outcome.value }, { headers: NO_STORE });
    }

    if (action === "publish-now") {
      if (!id) {
        return NextResponse.json({ error: "Queue item id is required." }, { status: 400, headers: NO_STORE });
      }
      const result = await publishQueueItemNow(id, { trigger: "admin" });
      if (result.status === "ok") {
        return NextResponse.json(
          { ok: true, item: result.item, run: result.run },
          { headers: NO_STORE },
        );
      }
      const status = result.status === "locked" ? 409 : 400;
      return NextResponse.json(
        { ok: false, error: result.error || "Could not publish this title.", item: result.item },
        { status, headers: NO_STORE },
      );
    }

    if (action === "cancel") {
      if (!id) {
        return NextResponse.json({ error: "Queue item id is required." }, { status: 400, headers: NO_STORE });
      }
      const outcome = await mutateState<MutationValue>("chore(upcoming): cancel queued title", (state) => {
        const item = state.items.find((entry) => entry.id === id);
        if (!item) return { value: { error: "Queue item not found.", status: 404 } };
        if (item.status !== "scheduled" && item.status !== "failed") {
          return {
            value: {
              error: "Only scheduled or failed titles can be cancelled.",
              status: 409,
            },
          };
        }
        const cancelled = { ...item, status: "cancelled" as const };
        delete cancelled.error;
        return {
          next: {
            ...state,
            items: state.items.map((entry) => (entry.id === id ? cancelled : entry)),
          },
          value: { item: cancelled },
        };
      });
      if (outcome.status === "locked") {
        return NextResponse.json(
          { error: "Another queue job is running. Try again shortly." },
          { status: 409, headers: NO_STORE },
        );
      }
      if (outcome.status === "error") {
        return NextResponse.json({ error: outcome.error }, { status: 500, headers: NO_STORE });
      }
      if (outcome.value.error) {
        return NextResponse.json(
          { error: outcome.value.error },
          {
            status: typeof outcome.value.status === "number" ? outcome.value.status : 400,
            headers: NO_STORE,
          },
        );
      }
      return NextResponse.json({ ok: true, item: outcome.value.item }, { headers: NO_STORE });
    }

    if (action === "remove") {
      if (!id) {
        return NextResponse.json({ error: "Queue item id is required." }, { status: 400, headers: NO_STORE });
      }
      const outcome = await mutateState<MutationValue>("chore(upcoming): remove queue row", (state) => {
        const item = state.items.find((entry) => entry.id === id);
        if (!item) return { value: { error: "Queue item not found.", status: 404 } };
        if (item.status === "scheduled") {
          return {
            value: { error: "Cancel a scheduled title before removing it.", status: 409 },
          };
        }
        if (item.status === "published" && !upcomingCatalogPersists()) {
          return {
            value: {
              error:
                "On this storage tier published queue rows are the movie catalog, so they cannot be removed here.",
              status: 409,
            },
          };
        }
        return {
          next: { ...state, items: state.items.filter((entry) => entry.id !== id) },
          value: { removedId: id },
        };
      });
      if (outcome.status === "locked") {
        return NextResponse.json(
          { error: "Another queue job is running. Try again shortly." },
          { status: 409, headers: NO_STORE },
        );
      }
      if (outcome.status === "error") {
        return NextResponse.json({ error: outcome.error }, { status: 500, headers: NO_STORE });
      }
      if (outcome.value.error) {
        return NextResponse.json(
          { error: outcome.value.error },
          {
            status: typeof outcome.value.status === "number" ? outcome.value.status : 400,
            headers: NO_STORE,
          },
        );
      }
      return NextResponse.json({ ok: true, removedId: id }, { headers: NO_STORE });
    }

    if (action === "run-due") {
      const outcome = await publishDueUpcoming({ trigger: "admin", force: true });
      return NextResponse.json(
        { ok: outcome.status !== "locked" && outcome.failed === 0, ...outcome },
        { headers: NO_STORE },
      );
    }

    return NextResponse.json({ error: "Unknown action." }, { status: 400, headers: NO_STORE });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message },
      { status: 500, headers: NO_STORE },
    );
  }
}
