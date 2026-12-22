// TOTT independent cron scheduler (Cloudflare Worker).
//
// Why this exists: GitHub Actions cron proved sparse and sometimes missed the
// 8:00 AM IST drop tick entirely. This Worker has its own Cloudflare cron
// triggers and calls the TOTT Pages automation endpoints with the shared
// SCHEDULER_SECRET. All work stays idempotent because each endpoint keeps its
// own lock and freshness gate:
//
//   */15 * * * *  -> publish due titles, then advance the persisted planner
//                    job (chunked across ticks if needed) and post a heartbeat.
//   0 * * * *     -> hero refresh, daily movie link+audit check, daily ops
//                    brief (each route skips itself when not due) + heartbeat.
//
// GET  /health      public liveness probe (no secrets).
// POST /run         manual tick (Authorization: Bearer SCHEDULER_SECRET).
// POST /run/maintenance  manual maintenance tick (same auth).

const TICK_CRON = "*/15 * * * *";
const MAINT_CRON = "0 * * * *";
const DEFAULT_BASE_URL = "https://tottorignal.pages.dev";
const TICK_BUDGET_MS = 13.5 * 60 * 1000;
const HEARTBEAT_TIMEOUT_MS = 45 * 1000;

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i += 1) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

async function post(env, path, body, timeoutMs, deadlineMs) {
  const base = (env.TARGET_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const remaining = deadlineMs - Date.now();
  const timeout = Math.max(500, Math.min(timeoutMs, remaining));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const started = Date.now();
  try {
    const response = await fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.SCHEDULER_SECRET}`,
        "Content-Type": "application/json",
        "User-Agent": "tott-cron-scheduler",
      },
      body: JSON.stringify(body ?? {}),
      signal: controller.signal,
    });
    const text = await response.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    return { response, json, text, durationMs: Date.now() - started };
  } catch (error) {
    return {
      response: null,
      json: null,
      text: "",
      durationMs: Date.now() - started,
      error:
        error && error.name === "AbortError"
          ? `timeout after ${timeout}ms`
          : String((error && error.message) || error),
    };
  } finally {
    clearTimeout(timer);
  }
}

function httpError(res) {
  if (res.error) return res.error;
  if (!res.response) return "no response";
  const message = res.json && (res.json.error || res.json.message);
  return `HTTP ${res.response.status}${message ? `: ${String(message).slice(0, 180)}` : ""}`;
}

function failed(name, res) {
  return {
    name,
    ok: false,
    durationMs: res.durationMs,
    error: httpError(res),
  };
}

function interpretPublish(res) {
  if (res.error || !res.response) return failed("publish", res);
  const body = res.json || {};
  if (res.response.status === 409 || body.locked || body.status === "locked") {
    return { name: "publish", ok: true, skipped: true, durationMs: res.durationMs, note: "publish already locked" };
  }
  if (!res.response.ok || body.ok === false) {
    const reason = body.error || `HTTP ${res.response.status}`;
    return { name: "publish", ok: false, durationMs: res.durationMs, error: String(reason).slice(0, 200) };
  }
  const note = `published ${body.published ?? 0}, failed ${body.failed ?? 0}, status ${body.status ?? "ok"}`;
  return { name: "publish", ok: true, durationMs: res.durationMs, note };
}

function interpretRefresher(name, res) {
  if (res.error || !res.response) return failed(name, res);
  const body = res.json || {};
  if (res.response.status === 409) {
    return { name, ok: true, skipped: true, durationMs: res.durationMs, note: "run already locked" };
  }
  if (!res.response.ok) {
    const reason = body.error || `HTTP ${res.response.status}`;
    return { name, ok: false, durationMs: res.durationMs, error: String(reason).slice(0, 200) };
  }
  if (typeof body.skipped === "string") {
    return { name, ok: true, skipped: true, durationMs: res.durationMs, note: body.skipped.slice(0, 200) };
  }
  const run = body.run;
  if (!run) {
    if (body.ok === false) {
      return { name, ok: false, durationMs: res.durationMs, error: String(body.error || "run failed").slice(0, 200) };
    }
    return { name, ok: true, durationMs: res.durationMs, note: "completed" };
  }
  const status = run.status || "unknown";
  if (status === "locked") {
    return { name, ok: true, skipped: true, durationMs: res.durationMs, note: "run already locked" };
  }
  if (status === "error") {
    return {
      name,
      ok: false,
      durationMs: res.durationMs,
      error: String(run.providerError || body.error || "run returned error").slice(0, 200),
      note: "status error",
    };
  }
  let note = `status ${status}`;
  if (run.summary) {
    note += `; replaced ${run.summary.replaced ?? 0}, kept ${run.summary.kept ?? 0}, errors ${run.summary.errors ?? 0}`;
  }
  if (body.ok === false) {
    return { name, ok: false, durationMs: res.durationMs, error: note, note };
  }
  return { name, ok: true, durationMs: res.durationMs, note };
}

function interpretMovies(res) {
  if (res.error || !res.response) return failed("movies", res);
  const body = res.json || {};
  if (typeof body.skipped === "string") {
    return { name: "movies", ok: true, skipped: true, durationMs: res.durationMs, note: body.skipped.slice(0, 200) };
  }
  if (!res.response.ok) {
    const reason = body.error || `HTTP ${res.response.status}`;
    return { name: "movies", ok: false, durationMs: res.durationMs, error: String(reason).slice(0, 200) };
  }
  const run = body.run;
  if (run && run.status === "locked") {
    return { name: "movies", ok: true, skipped: true, durationMs: res.durationMs, note: "run already locked" };
  }
  if (body.ok === false) {
    return {
      name: "movies",
      ok: false,
      durationMs: res.durationMs,
      error: String(body.error || (run && run.providerError) || "movie health failed").slice(0, 200),
    };
  }
  let note = run
    ? `checked ${run.checked ?? 0}, ok ${run.ok ?? 0}, dead ${run.dead ?? 0}, healed ${run.healed ?? 0}, unverified ${run.unverified ?? 0}`
    : "completed";
  const audit = body.audit;
  if (audit && typeof audit === "object") {
    if (audit.error) note += `; audit error: ${String(audit.error).slice(0, 120)}`;
    else note += `; audit checked ${audit.checked ?? 0}, unlisted ${audit.unlisted ?? 0}, suspects ${audit.suspects ?? 0}`;
  }
  return { name: "movies", ok: true, durationMs: res.durationMs, note };
}

function interpretDigest(res) {
  if (res.error || !res.response) return failed("digest", res);
  const body = res.json || {};
  if (!res.response.ok) {
    const reason = body.error || `HTTP ${res.response.status}`;
    return { name: "digest", ok: false, durationMs: res.durationMs, error: String(reason).slice(0, 200) };
  }
  if (typeof body.skipped === "string") {
    return { name: "digest", ok: true, skipped: true, durationMs: res.durationMs, note: body.skipped.slice(0, 200) };
  }
  if (body.ok === false) {
    return { name: "digest", ok: false, durationMs: res.durationMs, error: String(body.error || "digest failed").slice(0, 200) };
  }
  const digest = body.digest;
  return {
    name: "digest",
    ok: true,
    durationMs: res.durationMs,
    note: digest ? `source ${digest.source || "unknown"}` : "completed",
  };
}

async function runPrepare(env, deadlineMs) {
  let total = 0;
  let steps = 0;
  let jobId = null;
  let lastProgress = "";
  let last = null;

  while (Date.now() < deadlineMs) {
    const body = jobId ? { jobId } : { trigger: "cron" };
    const res = await post(env, "/api/upcoming/prepare", body, 90 * 1000, deadlineMs);
    total += res.durationMs;
    steps += 1;
    if (res.error || !res.response) {
      const prefix = steps > 1 ? `paused at step ${steps} (will resume next tick): ` : "";
      return {
        name: "prepare",
        ok: false,
        durationMs: total,
        error: `${prefix}${httpError(res)}`.slice(0, 240),
        note: jobId ? `job ${jobId}` : undefined,
      };
    }
    const json = res.json || {};
    if (res.response.status === 409 || json.locked) {
      if (steps === 1) {
        return { name: "prepare", ok: true, skipped: true, durationMs: total, note: "planner locked; retry next tick" };
      }
      return { name: "prepare", ok: true, durationMs: total, note: `paused at step ${steps}: planner locked` };
    }
    if (!res.response.ok) {
      const reason = json.error || `HTTP ${res.response.status}`;
      return {
        name: "prepare",
        ok: false,
        durationMs: total,
        error: `step ${steps}: ${String(reason).slice(0, 200)}`,
        ...(jobId ? { note: `job ${jobId}` } : {}),
      };
    }
    if (json.stale === true) {
      return { name: "prepare", ok: false, durationMs: total, error: "planner job went stale; will restart next tick" };
    }
    if (typeof json.progress === "string") lastProgress = json.progress.slice(0, 160);
    last = json;

    if (json.done !== false || !json.jobId) {
      const run = json.run;
      const status = (run && run.status) || "ok";
      if (status === "error") {
        return {
          name: "prepare",
          ok: false,
          durationMs: total,
          error: String((run && run.providerError) || json.error || "planner run error").slice(0, 200),
          note: `steps ${steps}, accepted ${run?.summary?.accepted ?? 0}, rejected ${run?.summary?.rejected ?? 0}`,
        };
      }
      if (status === "skipped") {
        return {
          name: "prepare",
          ok: true,
          skipped: true,
          durationMs: total,
          note: (typeof json.skipped === "string" ? json.skipped : "planner skipped").slice(0, 200),
        };
      }
      return {
        name: "prepare",
        ok: true,
        durationMs: total,
        note: `done in ${steps} step(s); accepted ${run?.summary?.accepted ?? 0}, rejected ${run?.summary?.rejected ?? 0}`,
      };
    }

    jobId = json.jobId;
    // Workers free plan allows 50 subrequests per invocation. Leave headroom
    // for the publish call, the heartbeat, and retries.
    if (steps >= 40) break;
  }

  return {
    name: "prepare",
    ok: true,
    durationMs: total,
    note: `budget reached at ${steps} step(s); ${lastProgress || (last && last.progress) || "job resumes next tick"}`.slice(0, 240),
  };
}

async function sendHeartbeat(env, trigger, tasks, startedAt) {
  const res = await post(
    env,
    "/api/ops/heartbeat",
    {
      source: "cloudflare-cron",
      trigger,
      durationMs: Date.now() - startedAt,
      tasks,
    },
    HEARTBEAT_TIMEOUT_MS,
    Date.now() + HEARTBEAT_TIMEOUT_MS,
  );
  if (res.error || !res.response || !res.response.ok) {
    return { name: "heartbeat", ok: false, error: httpError(res) };
  }
  const body = res.json || {};
  return {
    name: "heartbeat",
    ok: body.ok !== false,
    ...(body.recorded === false
      ? { note: "throttled (fresh heartbeat already stored)" }
      : { note: "stored" }),
  };
}

async function runTick(env) {
  const startedAt = Date.now();
  const deadline = startedAt + TICK_BUDGET_MS;
  const tasks = [];

  const publishRes = await post(env, "/api/upcoming/publish", { trigger: "cron" }, 60 * 1000, deadline);
  tasks.push(interpretPublish(publishRes));

  tasks.push(await runPrepare(env, deadline));

  const heartbeat = await sendHeartbeat(env, "tick", tasks, startedAt);
  if (!heartbeat.ok) tasks.push(heartbeat);
  const failures = tasks.filter((task) => !task.ok);
  const result = { kind: "tick", durationMs: Date.now() - startedAt, tasks, heartbeat };
  if (failures.length > 0) {
    const error = new Error(
      `scheduler tick had ${failures.length} failure(s): ${failures
        .map((task) => `${task.name}: ${task.error || task.note || "failed"}`)
        .join("; ")}`,
    );
    error.result = result;
    throw error;
  }
  return result;
}

async function runMaintenance(env) {
  const startedAt = Date.now();
  const deadline = startedAt + TICK_BUDGET_MS;
  const tasks = [];

  const heroRes = await post(
    env,
    "/api/hero/refresh",
    { trigger: "scheduler" },
    Math.min(6 * 60 * 1000, Math.max(1000, deadline - Date.now())),
    deadline,
  );
  tasks.push(interpretRefresher("hero", heroRes));

  const moviesRes = await post(
    env,
    "/api/movies/health",
    { trigger: "scheduler" },
    Math.min(4 * 60 * 1000, Math.max(1000, deadline - Date.now())),
    deadline,
  );
  tasks.push(interpretMovies(moviesRes));

  const digestRes = await post(
    env,
    "/api/ops/digest",
    { trigger: "scheduler" },
    Math.min(2 * 60 * 1000, Math.max(1000, deadline - Date.now())),
    deadline,
  );
  tasks.push(interpretDigest(digestRes));

  const heartbeat = await sendHeartbeat(env, "maintenance", tasks, startedAt);
  if (!heartbeat.ok) tasks.push(heartbeat);
  const failures = tasks.filter((task) => !task.ok);
  const result = { kind: "maintenance", durationMs: Date.now() - startedAt, tasks, heartbeat };
  if (failures.length > 0) {
    const error = new Error(
      `scheduler maintenance had ${failures.length} failure(s): ${failures
        .map((task) => `${task.name}: ${task.error || task.note || "failed"}`)
        .join("; ")}`,
    );
    error.result = result;
    throw error;
  }
  return result;
}

const worker = {
  async scheduled(event, env, ctx) {
    if (!env.SCHEDULER_SECRET) throw new Error("SCHEDULER_SECRET is not configured");
    const work = event.cron === MAINT_CRON ? runMaintenance(env) : runTick(env);
    ctx.waitUntil(work.catch(() => undefined));
    await work;
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json({
        ok: true,
        service: "tott-cron-scheduler",
        crons: { tick: TICK_CRON, maintenance: MAINT_CRON },
        target: env.TARGET_BASE_URL || DEFAULT_BASE_URL,
      });
    }
    if (request.method === "POST" && (url.pathname === "/run" || url.pathname === "/run/maintenance")) {
      const header = request.headers.get("authorization") || "";
      const supplied = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
      if (!env.SCHEDULER_SECRET || !safeEqual(supplied, env.SCHEDULER_SECRET)) {
        return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
      }
      try {
        const result =
          url.pathname === "/run/maintenance" ? await runMaintenance(env) : await runTick(env);
        return Response.json({ ok: true, result });
      } catch (error) {
        return Response.json(
          {
            ok: false,
            error: String((error && error.message) || error),
            ...(error && error.result ? { result: error.result } : {}),
          },
          { status: 500 },
        );
      }
    }
    return Response.json({ ok: false, error: "Not found" }, { status: 404 });
  },
};

export default worker;
