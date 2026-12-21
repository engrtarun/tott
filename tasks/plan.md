# Implementation Plan: AdminAssistant (v2)

Source spec: `docs/ADMIN_ASSISTANT_BLUEPRINT_V2.md` (supersedes v1 blueprint)

## Overview

Build an admin-only AI control room at `/admin/assistant` where the admin can chat with a deep assistant that knows every code file, DB logic, settings, health, activity, all 281 vault skills, web search, Qwen image generation (Kohinoor), yt-dlp, and screenshot understanding; chats are summarized/compacted and stored on GitHub in a separate folder; mutations and code changes require proposals + admin approval.

Provider chain: Groq → OpenRouter → Qwen (existing local bridge + `qwen_reverse.create_chat`, no separate Qwen API).
UI: dark mission-control, restrained framer-motion, no generic AI slop.

**Current status (21 Dec 2026): Phase 1 (UI + Groq, read-only) shipped; Phase 2 shipped except the external yt-dlp sidecar script; Phase 3 security tests + env/deploy docs done; full-state browser matrix still open. See `tasks/todo.md` for the per-item evidence notes. Later additions since this plan: Gemini provider, sources panel, IST language mirror/timeline, compact rail, per-provider budgets.**

## Architecture Decisions

- Reuse existing admin cookie auth (`isAdminRequest`) on every API route and the page login gate.
- Keep assistant provider logic separate from trailer automation (`lib/admin-assistant/providers.ts`).
- Provider-agnostic JSON action protocol (`{reply, actions, title?}`), tolerant parser, max 4 tool rounds.
- Phase 1 tools are read-only and auto-run with visible traces. Cost actions, proposals, code diffs come later.
- Knowledge = compact curated project map in prompt + generated source snapshot (`read_file`/`search_code`).
- Context = last 12 messages + 24k char budget + capped observations (7k chars). Rolling summary + `/compact` in Phase 2.
- Phase 1 chat history lives in browser `localStorage`; GitHub `admin-chats/` store replaces it in Phase 2.
- Skills = build-time index of all 281 vault skills (Phase 2).
- Web search = pluggable adapters + SSRF-safe `fetch_page` (Phase 2).
- yt-dlp + Kohinoor + vision = Phase 2 via tool runner / Qwen bridge / Workers AI.

## Task List

### Phase 0: Approval & setup
- [x] Admin approves Phase 1 scope (UI + Groq, rest later) + GitHub milestone
- [x] Milestone "AdminAssistant - Phase 1 (UI + Groq)" + issues #3, #4, #5
- [x] Qwen re-login handled — bridge `/v1/chat/completions` live; session refreshes lazily (`qwen_authenticated` flips true after next generation)
- [x] Decide GitHub chats repo, token scopes, branch/path — `ADMIN_CHATS_*` configured on Pages, chat-save E2E passed
- [ ] Decide production hosting for the yt-dlp tool runner (Qwen bridge is hosted on Render; tool runner sidecar not committed/hosted yet)
- [ ] Decide web search provider/keys — optional: keyless Bing RSS fallback works; keyed providers supported when keys are added

### Phase 1: Server foundation + UI + Groq — DONE
- [x] Task 1: `lib/admin-assistant/types.ts`, `knowledge.ts` (project map, system prompt, tool manifest), `context.ts` (token estimator, history selection, observations)
- [x] Task 2: `scripts/build-assistant-index.mjs` + `npm run assistant:index` → `code-snapshot.generated.ts` (107 files, 0.93 MB)
- [x] Task 3: `protocol.ts` tolerant JSON parser + secret redaction; `providers.ts` Groq chain with model fallback, OpenRouter/Qwen wired as config-gated steps
- [x] Task 4: `tools.ts` read tools (project/code/DB/settings/health/activity/catalog) + `orchestrator.ts` loop (4 rounds, 6 actions, dedupe, traces)
- [x] Task 5: `app/api/admin/assistant/route.ts` GET context / POST turn with auth, rate limit, body cap
- [x] Task 6: `/admin/assistant` UI (mission-control 3-pane, auth gate, sidebar, thread, markdown, traces, composer, inspector, mobile drawers, reduced motion) + nav link from `/admin`
- [x] Task 7: Unit tests + `npm test` (149), `npm run lint`, `npm run build` pass

### Phase 2: Advanced capabilities — DONE except yt-dlp sidecar
- [x] Task 8: GitHub chat store (`admin-chats/` CRUD/search, redaction, retry, public-repo guard) + UI chat management (`chats.ts`, `ChatSidebar.tsx`)
- [x] Task 9: Web tools (`web_search` adapters, SSRF-safe `fetch_page`) + composer toggle + sources UI (`web.ts`, `sources.ts`, `SourcesPanel.tsx`)
- [x] Task 10: Skills index generator (`npm run assistant:skills`) + `search_skills` / `load_skill` / `list_skill_categories` + inspector
- [x] Task 11: Vision pipeline (`vision.ts`, client image compression, `analyze_image` pre-pass) + inspector
- [x] Task 12: Kohinoor tools (`kohinoor_status`, `kohinoor_prompt_preview`, poster/hero jobs) — candidates returned in UI; no separate `apply_movie_artwork` tool
- [x] Task 13a: yt-dlp tools + client (`ytdlp_info/search/status`, `propose_ytdlp_download`, job polling, host allowlist)
- [ ] Task 13b: `scripts/assistant-tool-runner.py` sidecar (`/health`, `/tools/ytdlp/*`) — not in repo yet
- [x] Task 14: Qwen bridge `/v1/chat/completions` + health fields (opt-in `QWEN_CHAT_ENABLED=true`; live `/health` confirms `chat_supported:true`)
- [x] Task 15: Rolling summary + `/compact` + context meter + GitHub summary storage (`compact.ts`, `compact-rules.ts`, `ContextRail.tsx`, `compact/route.ts`)
- [x] Task 16: Proposal store + write tools (`propose_update_movie`, `propose_update_settings`, `propose_health_action`, `propose_movie_audit`, `propose_delete_movie`, `propose_code_change` gated by `GITHUB_CODE_WRITE=true`) + 30-min expiry + audit events + approval cards
- [ ] Task 17: Streaming responses (optional) + cost estimates — still optional/open

### Checkpoint: API (Phase 1)
- [x] Unauthorized → 401 on API routes
- [x] Read-only turn returns reply + traces
- [x] Live provider calls verified via production Groq automation (movie audit provider groq/model `openai/gpt-oss-120b`); the assistant route itself remains admin-auth-gated

### Checkpoint: UI (Phase 1)
- [x] `npm run build` compiles `/admin/assistant` page + API route
- [x] lint + typecheck clean
- [ ] Manual browser pass with live provider key (desktop + mobile) — auth-gated smoke checks only; full state matrix open (Phase 3)

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Worker can't run yt-dlp / reach localhost | Prod features unavailable | Tool runner + Qwen bridge via Tunnel/VPS with token; clear offline states |
| Qwen session revoked/expired | Qwen text/image/vision fail | Health banner + re-login; `qwen-session.mjs` refresh; Groq/OpenRouter fallback |
| Public GitHub repo stores chats | Privacy leak | Default private `ADMIN_CHATS_REPO`; explicit `ADMIN_CHATS_ALLOW_PUBLIC` guard + warning; redaction |
| Secrets leak via prompts/logs/git | Credential exposure | Never send env/keys; sanitized outputs; redaction; tests |
| Prompt injection via tool observations | Unsafe actions | Delimited untrusted observations; read-only Phase 1; server-side validation; approvals later |
| Hallucinated IDs/fields | Wrong answers | Tool-grounded rules in system prompt; snapshot + DB tools; citations |
| Context bloat | Wrong answers/slow | 12-message window, 24k char budget, 7k observation cap, 4 rounds |
| Snapshot bundle growth | Worker size/time | Excluded dirs, 180KB/file + 4MB total cap, warning >3MB (currently 0.93MB) |
| Provider quota/model retirement | Failed turns | Groq model fallback chain + retryable error rules; visible attempts |

## Open Questions
- Live Groq key: confirm `GROQ_API_KEY` or a key saved in Admin → Settings for production verification.
- GitHub chats repo: separate private repo vs existing repo folder? Branch/path?
- Bridge/tool-runner production hosting?
- Web search provider + key?
- yt-dlp downloads enabled in Phase 2 or metadata only? Storage (runner disk/R2)?
- Qwen re-login timing?
