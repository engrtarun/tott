# Implementation Plan: AdminAssistant (v2)

Source spec: `docs/ADMIN_ASSISTANT_BLUEPRINT_V2.md` (supersedes v1 blueprint)

## Overview

Build an admin-only AI control room at `/admin/assistant` where the admin can chat with a deep assistant that knows every code file, DB logic, settings, health, activity, all 281 vault skills, web search, Qwen image generation (Kohinoor), yt-dlp, and screenshot understanding; chats are summarized/compacted and stored on GitHub in a separate folder; mutations and code changes require proposals + admin approval.

Provider chain: Groq → OpenRouter → Qwen (existing local bridge + `qwen_reverse.create_chat`, no separate Qwen API).
UI: dark mission-control, restrained framer-motion, no generic AI slop.

**Current status (17 Dec 2026): Phase 1 (UI + Groq, read-only) implemented and verified locally. GitHub milestone #1 + issues #3/#4/#5 created. Later phases not started.**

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
- [ ] Qwen re-login (`npm run qwen:session`) before Phase 2 image/vision work
- [ ] Decide GitHub chats repo (private recommended), token scopes, branch/path
- [ ] Decide production hosting for Qwen bridge + yt-dlp tool runner (Tunnel/VPS vs local-only)
- [ ] Decide web search provider/keys; OpenRouter key later

### Phase 1: Server foundation + UI + Groq — DONE
- [x] Task 1: `lib/admin-assistant/types.ts`, `knowledge.ts` (project map, system prompt, tool manifest), `context.ts` (token estimator, history selection, observations)
- [x] Task 2: `scripts/build-assistant-index.mjs` + `npm run assistant:index` → `code-snapshot.generated.ts` (107 files, 0.93 MB)
- [x] Task 3: `protocol.ts` tolerant JSON parser + secret redaction; `providers.ts` Groq chain with model fallback, OpenRouter/Qwen wired as config-gated steps
- [x] Task 4: `tools.ts` read tools (project/code/DB/settings/health/activity/catalog) + `orchestrator.ts` loop (4 rounds, 6 actions, dedupe, traces)
- [x] Task 5: `app/api/admin/assistant/route.ts` GET context / POST turn with auth, rate limit, body cap
- [x] Task 6: `/admin/assistant` UI (mission-control 3-pane, auth gate, sidebar, thread, markdown, traces, composer, inspector, mobile drawers, reduced motion) + nav link from `/admin`
- [x] Task 7: Unit tests + `npm test` (149), `npm run lint`, `npm run build` pass

### Phase 2: Advanced capabilities (next)
- [ ] Task 8: GitHub chat store (`admin-chats/` CRUD/search, redaction, retry, public-repo guard) + UI chat management
- [ ] Task 9: Web tools (`web_search` adapters, SSRF-safe `fetch_page`) + composer toggle + sources UI
- [ ] Task 10: Skills index generator (all 281 vault skills) + `search_skills` / `load_skill` + inspector
- [ ] Task 11: Vision pipeline (`vision.ts`, client image compression, `analyze_image`) + inspector
- [ ] Task 12: Kohinoor tools (`kohinoor_prompt_preview`, Qwen poster/hero jobs, `apply_movie_artwork`)
- [ ] Task 13: yt-dlp tools + `scripts/assistant-tool-runner.py` (info/search/download jobs, limits)
- [ ] Task 14: Qwen bridge `/v1/chat/completions` (`qwen_reverse.create_chat`) + health fields
- [ ] Task 15: Rolling summary + `/compact` + context meter
- [ ] Task 16: Proposal store + write tools (`update_movie`, `update_settings`, `health_action`, `propose_code_change`) + audit
- [ ] Task 17: Streaming responses (optional) + cost estimates

### Checkpoint: API (Phase 1)
- [x] Unauthorized → 401 on API routes
- [x] Read-only turn returns reply + traces
- [ ] Verify live Groq turn with a real `GROQ_API_KEY` (local env had no key; path verified up to provider call)

### Checkpoint: UI (Phase 1)
- [x] `npm run build` compiles `/admin/assistant` page + API route
- [x] lint + typecheck clean
- [ ] Manual browser pass with live Groq key (desktop + mobile)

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
