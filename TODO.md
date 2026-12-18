# TODO - Scratch Pad

_Last updated: 2026-12-17_

## Ownership (user directive, 2026-12-17 ~12:50Z) — READ FIRST, both agents

- **Qwen = main agent's lane, do not edit:** `scripts/qwen-bridge.py` (image +
  chat endpoints, mode fast/auto/thinking, session GET/PUT), `scripts/qwen-session.mjs`
  (rotation sync / no-login), `lib/image-gen.ts` Qwen paths, Qwen env+secrets
  (Render `qwen-bridge` + Pages `QWEN_*`), `npm run ai:poster` pipeline.
- **AdminAssistant core = assistant agent's lane:** `app/admin/assistant/*`,
  `components/admin/assistant/*`, `lib/admin-assistant/*` (orchestrator, tools,
  UI), Groq/OpenRouter provider wiring.
- **Shared contract (stable):** assistant calls bridge
  `POST ${QWEN_IMAGE_URL}/v1/chat/completions` bearer `QWEN_IMAGE_TOKEN`,
  body `{model, messages, stream:false, tools?, mode?: "fast"|"auto"|"thinking"}`
  (default mode = `thinking`); response is OpenAI-shaped + `provider`, `mode`,
  optional `reasoning`, `images`. `/health` reports `chat_supported`,
  `chat_modes`, `default_chat_mode`.
- **User asks routed to main agent:** GitHub chat sync speed/multi-device/cost,
  API-limit smart handling (Groq 429 storm), nonsense-answer grounding — all
  touch assistant files, so they start after the assistant agent's current
  uncommitted batch (10 files) lands; bridge-side prerequisites are done here.
- **Pages env = shared, DO NOT overwrite (main agent, 2026-12-17 ~19:20Z):**
  production env of project `tottorignal` must keep `ADMIN_CHATS_REPO` +
  `ADMIN_CHATS_ALLOW_PUBLIC=true` (chat-save E2E gate). Env edits via
  `pages_edit` MERGE — never send a full env_vars map from a stale local copy,
  it strips keys (this race failed 4+ deploys today: 18→16 keys mid-build).
  If you own an env sync, add your keys only; never null/delete unknown ones.

## Priority

- [x] Local verification (tests, lint, build, localhost UI screenshots) (added: 2026-12-16)
- [x] Live deploy + final live verification (added: 2026-12-16, done: 2026-12-17)

## Done

- [x] Next on ToTT: queue store + pure schedule logic + tests (2026-12-16)
- [x] Groq day-ahead planner + asset verification gate + API (2026-12-16)
- [x] Strict free/embeddable YouTube rule: Groq prompt, paid-storefront reject, API embeddable / oEmbed gate, tests, studio + README copy (2026-12-16)
- [x] Groq-first provider resolution (uses Groq key whenever configured, falls back only otherwise) + hourly retry/partial backoff (2026-12-16)
- [x] Publish scheduler + homepage strip UI + preview modal (portaled to body) (2026-12-16)
- [x] Admin Next on ToTT studio page + settings (2026-12-16)
- [x] GitHub Actions cron workflow + README/env docs (2026-12-16)
- [x] Local end-to-end: strict dry-run fixture, publish-now → NOW LIVE strip/modal, movie page, search; desktop/mobile/light-theme Playwright checks (2026-12-16)
- [x] Checks: 125/125 tests, tsc clean, targeted eslint 0 errors, next build clean (2026-12-16)
- [x] Groq model fallback on 429/TPD + no browser_search for planner; 128/128 tests, tsc/eslint clean (2026-12-17)
- [x] Manual workflow_dispatch force prepare (bypasses window/backoff, respects batch/target) + 45m error retry + 1h55m partial top-up tick alignment (2026-12-17)
- [x] Live deploy `ccd96e1` on tottorignal.pages.dev; Groq prepared 3 verified free/embeddable titles (Jannat, Jannat 2, Murder 2) for Dec 18 8:00 AM IST, 5 rejected by verification gate; live strip + modal desktop/mobile clean; admin gate + API verified (2026-12-17)

## 🔴 High Priority
- [x] Chat-save E2E: **PASSED (2026-12-18 02:14Z)** — `PASS: list=github save=true load=200 delete=true gone=404` on production (deploy 345beb29). Root causes: (1) Cloudflare strips `plain_text` env vars at deploy finalize with NO API write (audit-verified) → keys must be `secret_text`; (2) ADMIN_CHATS_TOKEN lacked contents-write (403 "Resource not accessible by integration") → replaced via `.qwen/set-chats-token.ps1` (local GH_TOKEN engrtarun push:true, secret never printed). (added: 2026-12-17, done: 2026-12-18)
- [ ] Qwen multiple-chats issue: ek query se bahut sare chats bante hain - trace chat creation in qwen_reverse, find reuse/delete endpoints via webfetch, design chat lifecycle logic (kitne chats, kab tak) (added: 2026-12-17)
- [ ] Fix bridge ASGI 'Response content longer than Content-Length' 502 on /v1/images/generations (webfetch primary source first, no guessing) (added: 2026-12-17)
- [ ] Qwen img pipeline resume: bridge DOWN (8090 refused), access token expired (-12434s), refresh_token present -> ensure + start bridge + live generation test (added: 2026-12-17)
  - **BLOCKER update (2026-12-18):** `ensure` → `{"success":false,"error":"Token is revoked, please login again."}` (HTTP 200). Rotation-safety code exists in `ensure()` (lines 692-725, added 12-17) + 3-holder sync design (local/Render env/bridge, lines 730+). Hypotheses: (A) first rotation happened BEFORE the fix landed → local copy stale-revoked; (B) another holder (Render bridge) rotated and we never `sync`ed. Tried: nothing yet. Next: `npm run qwen:session -- sync` (pull newest rotation from bridge → ensure → push) → if still revoked, bridge/Render also stale → ONE fresh `capture` (patchright persistent PROFILE, hopefully just resume-auth, not full login) → bridge up → live generation. (added: 2026-12-18)
  - **Investigation result (2026-12-18 ~03:00Z):** ALL THREE holders probed dead — local capture copy (11:36Z), bridge disk `/v1/session` (12:55:55Z, adopted via `sync`), Render env `QWEN_SESSION_JSON` (15:49:47Z, adopted manually via Render API) — every one → "Token is revoked". Refined root cause (more likely than server-kill): the 15:49Z rotation CONSUMED the then-rt and issued a replacement (Y) in the response; Render's container likely ran pre-fix code (rotation-safety comment dated 2026-12-17, may have landed after 15:49) → Y never persisted → chain unrecoverable; all later "revoked" = the consumed copy, normal. Fixes landed 2026-12-18: (1) capture wait loop checked refresh_token cookie PRESENCE only → stale revoked cookie in persistent profile made capture "succeed" instantly with dead cookies, login screen never shown — now clears refresh_token/access_token cookies before page.goto (`scripts/qwen-session.mjs`); (2) `pullFromBridge` timeout 8s→90s (Render cold-start measured 85s; every cold pull silently failed → adoption path never ran). Fresh `capture` launched 03:00Z — needs ONE manual login (captcha auto-solved), then rotation-sync keeps it alive. (updated: 2026-12-18)
