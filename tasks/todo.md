# AdminAssistant TODO (v2)

Plan: `tasks/plan.md` · Blueprint: `docs/ADMIN_ASSISTANT_BLUEPRINT_V2.md`

> **Status (21 Dec 2026): Phase 1 and Phase 2 are implemented and wired into `/admin/assistant`; Phase 3 is done except the full-state browser pass.** The only Phase 2 piece still missing from the repo is the external yt-dlp sidecar (`scripts/assistant-tool-runner.py`) — the Worker-side tools, client, jobs and approval card are already in place. See the notes per item.

## Phase 0 — Approval & setup
- [x] Approve v2 blueprint + open decisions (user: start work, milestone on GitHub, Phase 1 only with UI + Groq)
- [x] GitHub milestone + issues created (`engrtarun/tott`, milestone #1)
- [x] Qwen session handled: bridge live on Render; `.qwen/chat-state.json` keeps one conversation and refreshes the session lazily on the next real generation (`qwen_authenticated` flips true after login/refresh)
- [x] GitHub chats repo + branch/path/token chosen: `ADMIN_CHATS_REPO` + `ADMIN_CHATS_ALLOW_PUBLIC` set on Pages; `ADMIN_CHATS_TOKEN` has contents-write; chat-save E2E passed (2026-12-18)
- [ ] Host the yt-dlp tool runner sidecar in production (local/tunnel/VPS) — still open; client reads `ASSISTANT_TOOL_RUNNER_URL` + `ASSISTANT_TOOL_RUNNER_TOKEN` and reports "runner unavailable" cleanly when unset
- [ ] Optional: add a keyed web search provider (`TAVILY_API_KEY` / `BRAVE_SEARCH_API_KEY` / `SERPER_API_KEY`); keyless Bing RSS fallback already works

## Phase 1 — Server foundation + UI + Groq (DONE)
- [x] Types, tool specs, context estimator + history selection + observation caps (`lib/admin-assistant/`)
- [x] Curated project map + strict system prompt (`knowledge.ts`)
- [x] Source snapshot generator + `npm run assistant:index` (107 files, 0.93 MB)
- [x] Groq provider with model fallback + OpenRouter/Qwen stubs in chain + tolerant JSON protocol parser
- [x] Read-only tools: `project_map`, `list_files`, `read_file`, `search_code`, `db_overview`, `list_movies`, `get_movie`, `get_catalog_stats`, `get_settings`, `get_health`, `get_activity`
- [x] Orchestrator loop (max 4 rounds, 6 actions/round, dedupe, capped observations, traces)
- [x] `/api/admin/assistant` GET context snapshot + POST turn, admin cookie auth, rate limit, body cap
- [x] `/admin/assistant` mission-control UI: auth gate, sidebar (local chats), thread, markdown renderer, tool traces, composer, context inspector rail, mobile drawers, reduced motion
- [x] Nav link from Admin Studio
- [x] Unit tests (`tests/admin-assistant.test.mts`, 15 tests) + `npm test` (149), lint, `npm run build` pass

## Phase 2 — Advanced capabilities (DONE except yt-dlp sidecar)
- [x] GitHub chat store under `admin-chats/` (CRUD, search, redaction, conflict retry, public-repo guard) + UI wiring — `lib/admin-assistant/chats.ts`, `ChatSidebar.tsx`; E2E saved/loaded/deleted on production
- [x] Web tools: `web_search` provider adapters (Tavily/Brave/Serper/Bing RSS) + SSRF-safe `fetch_page` + composer toggle + sources panel (`web.ts`, `sources.ts`, `SourcesPanel.tsx`)
- [x] Skills index generator (`npm run assistant:skills`) + `search_skills` / `load_skill` / `list_skill_categories` + inspector count
- [x] Vision pipeline: screenshot attach/paste/drop (client compression) + vision chain + `analyze_image` pre-pass in the orchestrator (`vision.ts`, `vision-rules.ts`, `client-image.ts`, `Composer.tsx`)
- [x] Kohinoor tools: `kohinoor_status`, `kohinoor_prompt_preview`, `kohinoor_generate_poster`, `kohinoor_generate_hero` (approval-gated jobs return poster/hero candidates; no separate `apply_movie_artwork` tool)
- [x] Qwen bridge `/v1/chat/completions` (`qwen_reverse.create_chat`) + health fields — live `/health` reports `chat_supported:true`; opt-in via `QWEN_CHAT_ENABLED=true`
- [x] Proposal store (`lib/admin-assistant/proposals.ts`, 30-min TTL, audit events, approval cards) + write tools validation/execution/audit (`propose_update_movie`, `propose_update_settings`, `propose_health_action`, `propose_movie_audit`, `propose_delete_movie`, `propose_code_change` gated by `GITHUB_CODE_WRITE=true`)
- [x] Rolling summary + `/compact` + context meter + GitHub summary storage (`compact.ts`, `compact-rules.ts`, `/api/admin/assistant/compact`, `ContextRail.tsx`, `summary`/`summaryCoveredCount` in chat meta)
- [x] yt-dlp tools + client: `ytdlp_status`, `ytdlp_info`, `ytdlp_search`, `propose_ytdlp_download`, jobs + allowlist (`ytdlp.ts`, `jobs.ts`, tests)
- [ ] yt-dlp tool runner sidecar `scripts/assistant-tool-runner.py` (`/health`, `/tools/ytdlp/info|search|download|jobs/:id`) — **still not in the repo**; without it download/metadata tools report runner unavailable in production

## Phase 3 — Hardening & verification
- [x] Security tests: path traversal (`validateCodeChangePath`), SSRF/public URL guard, secret/chat redaction, schema validation for movie/settings/health patches, image magic-byte checks, rate-limit/cooldown expiry, untrusted-observation framing (`tests/admin-assistant*.test.mts`)
- [ ] Full-state browser test desktop + mobile for every assistant state — auth-gated local/prod smoke checks done during Phase 2/3 builds and 21 Dec admin auth QA, but no exhaustive automated state matrix is committed
- [x] Env example + deploy notes (21 Dec 2026: `ADMIN_CHATS_*`, search, vision, yt-dlp runner, `QWEN_CHAT_ENABLED`, `GITHUB_CODE_WRITE` documented in `.env.example`; README has an `/admin/assistant` section with deploy notes)
