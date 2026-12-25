# TOTT — Watch Movies & Web Series

TOTT is a cinematic catalog for movies and web series: a hero carousel, curated
franchise rails (Maddock Horror Comedy Universe, YRF Spy Universe, Popular
Korean Movies and Popcorn Ready? Hollywood with Hindi dubs), a latest
releases grid, search, movie detail pages with a YouTube player, and an admin
studio for publishing new titles.

## Live

**https://tottorignal.pages.dev** — deployed on Cloudflare Pages (advanced mode)
with the [OpenNext adapter](https://opennext.js.org/cloudflare). The exact
`tott.pages.dev` subdomain was already registered by another account, so the
project lives at `tottorignal.pages.dev`. The same build also runs as a Worker
at https://tott.t9dev.workers.dev.

> Previously: https://tott.netlify.app/

## Stack

- **Framework:** Next.js 16 (App Router), React 19, TypeScript (strict)
- **Styling:** Tailwind CSS 4, custom dark/light theme tokens, Framer Motion, Lucide
- **Data:** MongoDB Atlas for admin-published movies + `data/youtube-movies.json` for the bundled catalog
- **Hosting:** Cloudflare Workers + Workers Static Assets (`@opennextjs/cloudflare`, Wrangler)

## What works without any environment variables

The bundled catalog still renders: homepage rails, search, movie detail pages
and the YouTube player. The admin studio and the latest-releases API return a
clear `503 — database not configured` until `MONGODB_URI` is set.

## Local development

```bash
npm install
cp .env.example .env.local   # optional: fill only what you need
npm run dev
```

Open http://localhost:3000. Admin panel: http://localhost:3000/admin

### Environment variables

| Variable | Used for |
| --- | --- |
| `MONGODB_URI` | MongoDB connection for `/api/movies` and admin-published titles (optional — trailer automation does not need it when GitHub storage is configured) |
| `GITHUB_TOKEN`, `GITHUB_REPO` | GitHub repo used as cloud storage for the hero lineup, run history, refresh lock and saved API keys when MongoDB is absent. `GITHUB_REPO` is `owner/name`; optional `GITHUB_BRANCH` (default: the repo default branch) and `GITHUB_STATE_PATH` (default: `data/runtime`). The token needs **Contents: Read and write** on that repo. State commits are prefixed `[Skip CI]` so Cloudflare Pages never rebuilds on them. |
| `YOUTUBE_API_KEY` | Official YouTube Data API v3 key. strongly recommended in production: verification and search then run through the API (one `videos.list` per 50 ids), avoiding YouTube 429s on Cloudflare IPs and the Workers 50-subrequest limit. Falls back to scraping without it. |
| `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET` | Admin login and signed 8-hour session cookie; the session secret also encrypts saved API keys when `SETTINGS_SECRET` is absent |
| `SETTINGS_SECRET` | Encrypts saved provider keys (OpenRouter/Qwen/Groq/Gemini/Grok) in the admin panel (falls back to `ADMIN_SESSION_SECRET`) |
| `OPENROUTER_API_KEY`, `QWEN_API_KEY` (or `DASHSCOPE_API_KEY`), `GROQ_API_KEY`, `GEMINI_API_KEY`, `XAI_API_KEY` | Optional fallback AI keys for the automation chain when none is saved in the admin panel. `QWEN_API_BASE_URL` overrides the DashScope-compatible base URL; Qwen can also use the chat bridge (`QWEN_IMAGE_URL` + `QWEN_CHAT_ENABLED=true`). |
| `OPENROUTER_MODEL`, `QWEN_CHAT_MODEL`, `GROQ_MODEL`, `GEMINI_MODEL`, `XAI_MODEL` | Optional model overrides (defaults: `openrouter/auto`, `qwen3.8-max`, `openai/gpt-oss-120b`, `gemini-3.5-flash`, `grok-4.7`) |
| `AUTOMATION_PROVIDER_ORDER` | Optional comma-separated order override (default `openrouter,qwen,groq,gemini,grok`; deterministic search/rules always runs last) |
| `CRON_SECRET`, `SCHEDULER_SECRET` | Bearer tokens for the GitHub Actions and the `tott-cron-scheduler` Worker (either works for `/api/hero/refresh`, `/api/upcoming/publish`, `/api/upcoming/prepare`, `/api/movies/health`, `/api/movies/audit`, `/api/ops/digest` and `/api/ops/heartbeat`) |
| `QWEN_IMAGE_URL` | Base URL of the legacy image bridge (default `http://127.0.0.1:8090`). Only a fallback for local dev or when the Workers AI `AI` binding fails; the deployed Worker generates posters with Workers AI first. |
| `QWEN_IMAGE_TOKEN` | Optional bearer token the bridge expects (`QWEN_BRIDGE_TOKEN` on the Python side) |
| `QWEN_ARTWORK_LIMIT` | Backdrops generated per automation run (default `1`, max `3`) |
| `WORKERS_AI_IMAGE_MODEL` | Workers AI image model (default `@cf/black-forest-labs/flux-2-klein-9b`) |
| `QWEN_TOKEN` | chat.qwen.ai bearer token. **Required for the qwen provider** — anonymous guest access is blocked by Aliyun risk control and the package's device-login endpoint returns 405. Without it the bridge falls back to a keyless provider. |
| `OMDB_API_KEY` | Admin auto-fill via `/api/omdb`, and second poster source for Next on ToTT |
| `TMDB_READ_ACCESS_TOKEN` (or `TMDB_API_KEY`) | Server-side TMDB proxy at `/api/tmdb`, and preferred poster source for Next on ToTT |

Never commit real values. Set them on Cloudflare with
`npx wrangler secret put <NAME>` (see `.env.example`).

### How the hero trailers work

The hero carousel embeds the latest **official** YouTube trailer for each featured
title. `data/hero-trailers.json` is the curated seed: hero copy (title, badge,
genre, certification) plus the rules used to find the right upload (search query,
required title words, official-channel allow-list, exclusions, Hindi requirement).
The component only reads a video id, so no trailer is hardcoded in the UI.

**Runtime storage.** The live lineup is `hero_trailers/current` in MongoDB when
`MONGODB_URI` is set; otherwise the app reads and writes small JSON files in the
GitHub repo itself (`GITHUB_TOKEN` + `GITHUB_REPO`, default path `data/runtime/`),
which removes the MongoDB dependency entirely. `data/hero-trailers.json` stays as
the seed/fallback, and during local development the app uses `.data/` so admin
screens work with no external service at all. Day-to-day trailer changes
therefore do not need a commit or redeploy.

**Admin panel.** Sign in at `/admin`, open **Trailer Automation**, and paste an
OpenRouter, Qwen (DashScope), Groq, Gemini or Grok API key. Keys are encrypted
with AES-256-GCM before they are stored and only a masked hint is ever returned
to the browser. The panel also has Test key, model pickers, a provider
preference, a daily-refresh switch, Run now, the release-aware hero slate view
(stage, score, expiry, keep reasons) and the audit log of the last runs (which
candidates were rejected and why).

**Fake / old trailer guard.** AI is only allowed to propose an 11-character video
id. Every candidate is then fetched directly from YouTube and must pass all of
these deterministic checks before it can go live:

- playable, embeds outside YouTube, not a live stream
- uploaded by one of the title's allow-listed official channels
- title contains the required title words (e.g. "part three", not "part two")
- an actual trailer, not a teaser, clip, song, review, reaction, fan-made,
  AI trailer, or full movie
- duration and publish date fit the title (a 2026 release cannot use a 2023 upload)
- English-origin titles must have a Hindi signal in the audio, title or description
- playable without restrictions: age-restricted, sign-in-required, region-blocked
  and wrong-audio-language candidates are rejected. A YouTube bot check is
  reported as "bot check" and retried later instead of hiding anything.

**Daily discovery and slate rotation.** Each run also runs one rotating YouTube
search (Bollywood, OTT, regional-dubbed, Hollywood-Hindi) restricted to the
official studio/label channel allow-list in `lib/hero-slate.ts`. Candidates pass
the same guard, then the pure slate planner:

- derives the release stage (`upcoming`, `theatrical`, `ott`, `catalog`) from
  `releaseDate`/`releaseType`/tags and applies expiry windows (30d after an
  upcoming release, 56d/60d after release, 45d for undated discoveries)
- ranks by audience fit (telemetry or Hindi/Indian/genre heuristic) + YouTube
  hype (views, likes, recency) + release relevance
- fills the 18-slide cap, rotates out the weakest non-pinned slide only when a
  new discovery beats it by a 4-point margin, and never drops pinned slides
- records explicit keep/remove reasons and stage/score on every run item, and
  surfaces the live slate in `/admin/automation` and `/api/hero/status`

An existing verified trailer is sticky: a candidate must score at least 10 points
higher (and ≥ 90) to replace it. If a re-check is blocked by YouTube, the current
slide is kept instead of being treated as broken. Pinned slides are never touched.
Every run is recorded with per-slide decisions and reject reasons.

**Refresh schedule.** The `tott-cron-scheduler` Worker (separate from the
BlackStudy cron) is the primary trigger: its 15-minute tick calls publish +
prepare, and its hourly maintenance pass calls `/api/hero/refresh`,
`/api/movies/health`, `/api/ops/digest` and `/api/ops/heartbeat`. The endpoints
gate themselves: an ok hero run permits the next automatic run after ~20 hours
(shorter retries for error/partial/locked), the planner has its own IST window,
and the ops brief runs once per 20 hours. `GET /api/ops/health` and the System
Trust card on `/admin/health` show freshness SLAs, heartbeat age and outcomes.
The GitHub workflows (`update-hero-trailers.yml`, `next-on-tott.yml`,
`ai-ops-digest.yml`) remain as backup triggers and accept either `CRON_SECRET`
or `SCHEDULER_SECRET`. Auto mode tries OpenRouter, then Qwen, Groq, Gemini and
Grok; if every provider fails or no key is configured, it falls back to
deterministic YouTube search plus the same validator. The old
`scripts/update-trailers.mjs` remains available as a manual tool
(`npm run trailers:update` / `npm run trailers:check`), but is no longer the
automation path.

To enable the scheduled job, set `TOTT_SITE_URL` as a GitHub Actions **variable**
(e.g. `https://tottorignal.pages.dev`) and `CRON_SECRET` as a repository
**secret**. On the app side, set `GITHUB_TOKEN` + `GITHUB_REPO` in Cloudflare so
the app can store its state in the repo (or `MONGODB_URI` if you prefer Atlas),
plus `SETTINGS_SECRET` and `ADMIN_SESSION_SECRET` — or paste the AI key in the
admin panel after deploying.

The old MP4 files in `public/trailers/` are no longer used by the carousel. They
are left in the repo for now, and `scripts/build-pages.mjs` still excludes them
from the Pages output.

### Daily movie link and restriction health

`POST /api/movies/health` checks every checkable catalog title (scheduled by the
scheduler Worker and `.github/workflows/...` backup) and classifies what YouTube
returns:

- `age-restricted`, `sign-in-required`, `region-blocked` and `wrong-audio-language`
  are blocking: the entry becomes `dead`, stays hidden from users, and the run
  searches for a verified full-movie re-upload. If a re-upload passes the guard
  (`verifyReupload`) it is stored as `replacement` and healed automatically;
  otherwise it waits for Keep/Hide on `/admin/health`.
- A `bot-check` probe is **not** treated as a dead link: the entry becomes
  `unverified`, stays visible, and is retried on the next run. Bot checks also
  never reject a replacement candidate as a policy violation.
- The expected audio language comes from catalog tags/language (Hindi, Haryanvi,
  Bollywood, etc. → `hi`/regional code; untagged Hollywood/Korean originals are
  unconstrained). `/admin/health` shows a restriction badge and detail for every
  affected entry, and `/api/ops/health` includes active restriction counts.

### Next on ToTT (day-ahead premiere queue)

The homepage has a "Next on ToTT" band (right under the hero) that previews the
next slate of movies and flips cards to **NOW LIVE** at the scheduled drop. The
planner runs a day ahead: AI proposes titles + metadata only, and every link
is then found and verified deterministically by code before a title can enter
the queue.

- **Queue storage.** Same tier pattern as trailer automation: MongoDB
  (`tott_movies.upcoming_queue`, single doc `_id: "current"`) → GitHub JSON
  (`GITHUB_STATE_PATH/upcoming-queue.json`) → `.data/upcoming-queue.json` during
  local development. Locks use `upcoming_locks` / `upcoming-lock.json` with a
  short TTL so overlapping cron/manual runs do not duplicate work.
- **Planner (provider chain).** `lib/upcoming-planner.ts` walks the whole
  resolved provider chain in order — OpenRouter, Qwen, Groq, Gemini, Grok (any
  saved admin key or env key) with per-provider model retries — instead of
  stopping at the first missing/rate-limited key. If every AI provider fails it
  still continues with deterministic YouTube search and verification, records
  the provider errors, and produces a slate. Slate calls skip the
  browser-search tool. The prompt asks for a mixed slate across Bollywood,
  Hollywood, Haryanvi, Korean and other regional cinema, and code round-robins
  those buckets while verifying. The model proposes titles
  + metadata only; code drops titles already in the catalog or queue, then
  verifies each one: exact-title Wikipedia lookup (search + `titles=`
  fallback, with the film's pageimage poster carried along at zero extra
  subrequests) and OMDb, then YouTube search + `verifyCandidate` for the
  official trailer, YouTube search + the strict full-movie gate (explicit Full
  Movie marker, no review/explainer/commentary markers in title or description,
  45m–4h runtime within 88–115% of the web-verified film runtime, Hindi
  audio/dub signal for non-Hindi picks) + the embeddability gate for a public,
  **free, embeddable** full-movie upload (explicit YouTube Data API
  `status.embeddable` when `YOUTUBE_API_KEY` is set, otherwise an oEmbed
  confirmation; paid/rental storefront channels and embedding-disabled videos
  are rejected), and a **9:16 poster**. The poster check uses the verified
  Wikipedia/OMDb poster when available (otherwise TMDB → OMDb) and then the
  verified IMDb suggestion poster; sharp native 9:16 art is kept after vision
  review, while other usable references are outpainted to 9:16 by Workers AI
  (`AI` binding, FLUX.2 klein) with the legacy Qwen bridge only as fallback. The
  output dimensions/bytes are verified, vision-checked when available, and the
  bytes are stored via `storeMoviePoster`. When both generators fail (for
  example Workers AI's daily free neuron allocation is exhausted and the Qwen
  bridge token is missing), the sharpest verified official IMDb/Wikipedia/TMDB/
  OMDb portrait poster is stored as an explicit `fallback: true` poster instead
  of rejecting the title; the 9:16 card crops it with `object-cover` and the
  row keeps `fallback: true` so a later upgrade pass can replace it with a
  9:16 render once generation recovers. Quota/auth/provider outages
  are classified as transient, so they never blacklist proposed films for a
  week. Every candidate is verified across
  three small resumable Worker invocations so the 50-subrequest limit is never
  exceeded. Groq's prompt explicitly forbids upload-style junk, actor/credit
  titles, hashtags, wrong years and already-tried films, and rejects HTML
  entities are decoded before validation.
  Only items passing `evaluateUpcomingAssets` are
  queued as `scheduled` with a `publishAt` of the next IST drop hour (default
  8:00 AM IST, batch size 7, clamped 7–8, planner window opens 9:00 AM IST for
  the following day). Legacy scheduled rows with non-9:16 posters keep their
  slot and are upgraded in place on the next prepare run. A successful slate is
  not re-planned for 18 hours; an
  empty failed run retries hourly and a partially filled slate tops up after 2
  hours, so the daily drop gets filled without spamming Groq.
- **Publishing.** `lib/upcoming-publish.ts` publishes due items atomically and
  idempotently: with MongoDB each published movie is upserted into
  `tott_movies.movies` using the queue id as `_id`; on the GitHub/dev tiers the
  published queue row itself is the catalog. The hourly
  `.github/workflows/next-on-tott.yml` calls `/api/upcoming/publish` then
  `/api/upcoming/prepare` with `CRON_SECRET` (cron `30 * * * *` lands exactly on
  the IST hour), and homepage renders / `GET /api/upcoming` also run a
  best-effort lazy publish so the drop is on time even if cron is delayed.
  Published cards stay in the strip as NOW LIVE for about 24 hours, and
  published movies appear in Latest Releases, search and `/movie/[id]`.
- **The strip.** The homepage `NextOnTott` band follows Zee5's "Next on Zee 5"
  layout: a left column carries the stacked `Next on ToTT` brand text with a
  live countdown card (reference-proportioned dark gradient card with orange →
  purple border, layered `New Update` / `release In` lines and a gradient timer
  pill whose digits odometer-roll with motion blur; reduced motion snaps without
  blur) directly beneath it, beside a horizontal rail of 9:16 poster cards. It
  hides when the queue is empty, renders after the tag rails just above Latest
  Releases by default (admin reorder can move it), flips cards to NOW LIVE at
  the drop, and opens an accessible trailer preview with keyboard support and
  reduced-motion handling.
- **Admin studio.** `/admin/releases` (linked from the admin header as **Next
  on ToTT**) shows the queue with verified poster/trailer/movie chips and links,
  Publish now / Cancel / Retry / Remove actions, Publish due now, planner
  Dry-run preview + Run now, `autoPrepare` / `autoPublish` / drop hour / planner
  hour / batch size settings, and run history with per-title reasons.
- **Local verification without a Groq key.** In `npm run dev` only,
  `POST /api/upcoming/prepare` accepts a `devSlate` fixture in the body instead
  of calling Groq; the real YouTube search and poster verification still run,
  so the queue/strip/publish flow can be exercised end to end. The `devSlate`
  parameter is ignored outside development.
- **Env.** Needs `CRON_SECRET` for the workflow, `ADMIN_PASSWORD` +
  `ADMIN_SESSION_SECRET` for the admin studio, and AI keys saved in the admin
  panel (or `GROQ_API_KEY`). The Workers AI `AI` binding (FLUX.2 klein) is the
  primary 9:16 poster generator in production. `TMDB_READ_ACCESS_TOKEN` /
  `OMDB_API_KEY` are optional extra poster sources; Wikipedia pageimages and
  verified YouTube thumbnails work without them. `QWEN_IMAGE_URL` (the legacy
  Qwen bridge) is only needed as a local-dev fallback when the `AI` binding is
  unavailable; if both generators fail and no verified official portrait poster
  is available the title is rejected with the exact error in the run history.
  `YOUTUBE_API_KEY` is strongly recommended in production so search and
  metadata lookups stay within quota.

### Daily Groq / Next on ToTT automation checklist

- Cloudflare Pages production env: one or more provider keys (`OPENROUTER_API_KEY`,
  `QWEN_API_KEY`/`DASHSCOPE_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY` — or keys
  saved in Admin → Settings) + `SETTINGS_SECRET`, `YOUTUBE_API_KEY` (recommended),
  `CRON_SECRET`/`SCHEDULER_SECRET`, `ADMIN_PASSWORD` + `ADMIN_SESSION_SECRET`, and
  the GitHub storage vars (`GITHUB_TOKEN`, `GITHUB_REPO`) so queue updates persist.
- GitHub repo settings: Actions **variable** `TOTT_SITE_URL`
  (`https://tottorignal.pages.dev`) and Actions **secret** `CRON_SECRET`
  (same value as the Pages secret). `.github/workflows/next-on-tott.yml` runs
  hourly at `:30` UTC (on the IST hour): every tick publishes due titles, and
  from 9:00 AM IST (default) prepares tomorrow's slate for the 8:00 AM IST
  drop. A good slate is not re-planned for 18 hours; a failed run retries on
  the next hourly tick (45-minute backoff) and a partial slate tops up after
  2 hours.
- **Daily AI Ops Brief.** `.github/workflows/ai-ops-digest.yml` calls
  `POST /api/ops/digest` every day at 11:00 AM IST (05:30 UTC) with
  `CRON_SECRET`. The endpoint gathers the live queue, link health, movie audit,
  hero refresh history, recent automation failures and configured providers,
  asks the resolved provider chain for a grounded Hinglish brief (strict JSON,
  facts injected into the prompt), falls back to deterministic rules if every
  provider fails, and stores the result in `ops-digest.json` (MongoDB
  `ops_digest`, else GitHub `[Skip CI]`, else `.data/`). The latest brief is
  shown in the card at the top of `/admin/health`; admins can press **Refresh
  brief** to regenerate it on demand. It never mutates queue or health state.
- Manual check: GitHub Actions → **Next on ToTT schedule** → Run workflow with
  `mode: prepare` or `publish`. A manual dispatch sends `force: true`, which
  bypasses the planner window/backoff once (while still respecting batch size
  and already-scheduled counts) so you can test the planner immediately; use
  **Dry-run preview** / **Run planner now** in `/admin/releases` for the same
  from the studio.

### AdminAssistant (`/admin/assistant`)

Admin-only control room (`lib/admin-assistant/` + `app/admin/assistant/`) with
an approval-gated tool loop. It indexes the codebase (`npm run assistant:index`),
the skill vault (`npm run assistant:skills`), GitHub chats (`admin-chats/<id>/`),
web search/fetch, screenshot vision, Kohinoor artwork jobs, yt-dlp metadata
tools and proposals for movie/settings/health/code changes.

- **Provider chain:** `ASSISTANT_PROVIDER_ORDER` (default
  `groq,openrouter,qwen,gemini`). Groq/OpenRouter/Gemini reuse the keys from the
  environment or Admin → Settings; the Qwen path is opt-in
  (`QWEN_CHAT_ENABLED=true`). If a provider hits 429/retirement the next one
  takes over and the UI notes the fallback.
- **Chats:** saved to GitHub via `ADMIN_CHATS_REPO`/`ADMIN_CHATS_TOKEN` (falls
  back to `GITHUB_REPO`/`GITHUB_TOKEN`), path `ADMIN_CHATS_PATH` (default
  `admin-chats`). A public repo is refused unless `ADMIN_CHATS_ALLOW_PUBLIC=true`;
  payloads are redacted and image blobs are stripped before saving. Deletes
  remove the files from the branch tip, not old git history.
- **Approvals:** cost/write tools (`kohinoor_generate_poster`,
  `kohinoor_generate_hero`, `propose_ytdlp_download`, `propose_update_movie`,
  `propose_update_settings`, `propose_health_action`, `propose_movie_audit`,
  `propose_delete_movie`, `propose_code_change`) only create 30-minute
  proposals; nothing changes until the admin presses Approve. Code changes
  additionally need `GITHUB_CODE_WRITE=true` and always target an
  `assistant/<slug>` branch.
- **Deploy notes:** set the needed keys as Worker secrets
  (`npx wrangler secret put <NAME>`), and set `ASSISTANT_TOOL_RUNNER_URL` +
  `ASSISTANT_TOOL_RUNNER_TOKEN` only if a yt-dlp sidecar is reachable — without
  it those tools report "runner offline" cleanly while read tools still work.
  `WEB_SEARCH_PROVIDER` and the search keys are optional as well.
- **Daily AI Ops Brief:** `/admin/health` shows the latest generated brief;
  `POST /api/ops/digest` (cron secret or admin session) and
  `.github/workflows/ai-ops-digest.yml` refresh it daily. `GET /api/ops/digest`
  returns the latest stored digest for admins.

### Artwork and 2:3 posters (Workers AI)

`wrangler.worker.jsonc` binds Workers AI as `AI`, so the deployed Worker can
generate images itself — no local bridge, no tunnel, no captcha. The model is
FLUX.2 [klein] (`@cf/black-forest-labs/flux-2-klein-9b`), which takes a
reference image and honours an explicit `width`/`height`, so a 16:9 YouTube
thumbnail is **outpainted** into a true 2:3 poster (1024×1536) instead of being
cropped, letterboxed or blurred. The output has to be requested as
`multipart/form-data`; a JSON body is rejected with
`required properties at '/' are 'multipart'`.

The admin **AI Poster Studio** card sits inside the poster field: paste the
YouTube thumbnail URL, press *Generate poster*, and it returns two candidates
(`clean` keeps the title and logo but drops tiny presenter strips; `preserve`
tries to keep every element). Pick one and it drops straight into the existing
upload flow. Publishing a poster that is still a data URL first commits the
bytes to `public/artwork/posters/<videoId>.jpg` and stores that path, so no
megabyte base64 blob ever reaches MongoDB and no temporary CDN URL is kept.

Bulk backfill runs the same model from this machine:

```bash
npm run ai:serve                         # wrangler dev with the AI binding, port 8787
npm run ai:poster -- --limit 5           # writes public/artwork/posters/<id>.jpg
npm run ai:poster -- --ids <videoId> --force --style preserve
```

`scripts/ai-outpaint/worker.js` is that local service (`POST /generate`,
`GET /health`); `scripts/qwen-poster.mjs` writes the bytes into
`public/artwork/posters/` and repoints `poster` in the catalog. Nothing stores a
CDN URL. Requests are spaced ~2.5 s apart, and `--via bridge` still uses the old
local bridge when someone needs it.

> The model is not perfect at small print: with `clean` the presenter strip is
> deliberately omitted rather than misspelled, which is why the two candidates
> exist.

### Legacy: the qwen bridge

Before the AI binding existed, artwork came from a local Python bridge. It is
still supported for `next dev` and for reference-image requests, but it needs a
logged-in chat.qwen.ai session and trips Aliyun risk control when driven from a
script, so it is not the production path.

```bash
npm run qwen:setup                      # creates .qwen/venv and installs qwen-reverse
QWEN_TOKEN=<chat.qwen.ai bearer token> npm run qwen:bridge
npm run qwen:artwork -- --limit 3       # writes public/artwork/hero/<id>.jpg
```

`scripts/qwen-bridge.py` speaks the OpenAI images API (`POST /v1/images/generations`,
`GET /health`) so the app never depends on a specific generator:

- **qwen** — qwen-reverse, used when `QWEN_TOKEN` is present.
- **pollinations** — keyless fallback on the free tier (watermarked, ~896×504) so
  artwork still flows without a token.

Generated bytes are committed through the GitHub Contents API and served from
`/api/artwork/...`, or straight from `public/` when the file ships with the repo.

## API routes

- `GET|POST|DELETE /api/movies` — list / publish / delete movies (writes require admin session)
- `GET|POST|DELETE /api/admin-auth` — session status / login / logout
- `GET|POST|DELETE /api/settings` — masked AI settings, save/test keys (admin session)
- `GET /api/hero/status` — hero state, settings and run history for the automation screen
- `POST /api/hero/refresh` — run the trailer refresh (admin session or `CRON_SECRET`)
- `GET /api/upcoming` — public Next on ToTT strip payload (NOW LIVE + next drop; runs a lazy publish tick)
- `POST /api/upcoming/prepare` — run the day-ahead planner + asset verification (admin session or `CRON_SECRET`)
- `POST /api/upcoming/publish` — publish due scheduled titles (admin session or `CRON_SECRET`)
- `GET|POST /api/upcoming/manage` — Next on ToTT studio status and queue/settings actions (admin session)
- `GET|POST /api/ops/digest` - latest daily AI Ops Brief / regenerate it (admin session; POST also accepts `CRON_SECRET`)
- `GET /api/omdb?title=...` - server-side OMDb proxy
- `GET /api/tmdb?id=...` — server-side TMDB proxy
- `GET /api/thumbnail` — generator status for the admin panel (admin session)
- `POST /api/thumbnail` — generate one image, or `count: 2` for a pair of 2:3 poster candidates; returns preview data URLs (admin session)
- `POST /api/thumbnail/persist` — store a generated data URL permanently: commit it as `public/artwork/posters/<videoId>.<ext>` when GitHub storage is configured, or write it into `public/` during local development (admin session)
- `GET /api/artwork/[...path]` — serves artwork committed to `public/artwork/` straight from the repo

Static pages copied from the original 4KHDHub design (`about`, `contact`,
`dmca`, `privacy-policy`, `category/...`) are served directly from `public/`.

## Deploy to Cloudflare

The build produces a Worker plus static assets. Both `main` deploys and local
deploys use the same command:

```bash
npm run deploy
# = opennextjs-cloudflare build && opennextjs-cloudflare deploy
```

Worker config lives in `wrangler.worker.jsonc` (`name: tott`, `.open-next/worker.js`,
assets in `.open-next/assets`, `nodejs_compat` for MongoDB).

For Cloudflare **Pages** (https://tottorignal.pages.dev), the project is connected to
GitHub and its build command is `npm run pages:build` with output directory
`.pages-output`. Pages reads `wrangler.toml` for compatibility flags;
`wrangler.worker.jsonc` is the Worker deploy config. That command builds the app, bundles the OpenNext Worker with
`wrangler deploy --dry-run`, and assembles `_worker.js` + static assets into the
Pages output. `scripts/build-pages.mjs` excludes the trailer MP4s.

Useful scripts: `npm run dev`, `npm run build`, `npm run lint`, `npm test`,
`npm run preview` (local Worker), `npm run pages:build`, `npm run trailers:update`,
`npm run trailers:check`, `npm run cf-typegen`.

## Repository notes

- `DEVELOPMENT_PLAN.md` is the original chunk-by-chunk roadmap; the top section
  records what is actually shipped today.
- `4kHDHUB_NEW_LOGIC.txt` explains how the static 4KHDHub design was ported to
  React/Next.js.
- `AGENTS.md` is the entry point for coding agents. Keep the managed
  `nextjs-agent-rules` block at the top intact; the rest defines the mandatory
  GitHub issue-first workflow, labels, milestones, naming, and storytelling
  rules. See `CONTRIBUTING.md`,
  [`docs/GITHUB_ISSUES_WORKFLOW.md`](docs/GITHUB_ISSUES_WORKFLOW.md), and
  `.opencode/skill/`.
