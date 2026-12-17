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
