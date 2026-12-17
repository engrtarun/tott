# AdminAssistant TODO (v2)

Plan: `tasks/plan.md` · Blueprint: `docs/ADMIN_ASSISTANT_BLUEPRINT_V2.md`

> **Phase 1 (UI + Groq) — implemented 17 Dec 2026.** Later phases (web search, 281 skills, GitHub chats, Qwen image, vision, yt-dlp, proposals) remain open below.

## Phase 0 — Approval & setup
- [x] Approve v2 blueprint + open decisions (user: start work, milestone on GitHub, Phase 1 only with UI + Groq)
- [x] GitHub milestone + issues created (`engrtarun/tott`, milestone #1)
- [ ] Re-login Qwen session (`npm run qwen:session`) — needed in Phase 2, not Phase 1
- [ ] Choose GitHub chats repo (private recommended) + branch/path + token scopes
- [ ] Choose production bridge/tool-runner hosting (Tunnel/VPS vs local-only)
- [ ] Choose web search provider/key; OpenRouter key later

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

## Phase 2 — Advanced capabilities (next)
- [ ] GitHub chat store under `admin-chats/` (CRUD, search, redaction, conflict retry, public-repo guard) + UI wiring
- [ ] Web tools: `web_search` provider adapters + SSRF-safe `fetch_page` + composer toggle
- [ ] Skills index generator (all 281 vault skills) + `search_skills` / `load_skill` + inspector count
- [ ] Vision pipeline: screenshot attach/paste (client compression) + vision chain + `analyze_image`
- [ ] Kohinoor tools: Qwen prompt preview, poster/hero confirmation jobs, apply artwork proposal
- [ ] yt-dlp tools + tool runner (`info`, `search`, `download` jobs + limits)
- [ ] Qwen bridge `/v1/chat/completions` (`qwen_reverse.create_chat`) + health fields
- [ ] Proposal store + write tools validation/execution + audit
- [ ] Rolling summary + `/compact` + context meter + GitHub summary storage

## Phase 3 — Hardening & verification
- [ ] Security tests (path traversal, prompt injection, redaction, SSRF, replay/expiry)
- [ ] Browser test desktop + mobile for every state
- [ ] Env example + deploy notes (config before push)
