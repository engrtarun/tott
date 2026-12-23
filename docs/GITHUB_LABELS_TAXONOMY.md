# GitHub labels taxonomy (119 labels)

Researched from GitHub default labels (10), `anomalyco/opencode` (78) and
`vercel/next.js` (89), mapped to `engrtarun/tott` modules, workflows and providers.
See `labels.json` for the machine-readable name/color/description set and
`scripts/setup-github-labels.mjs` for idempotent installation in another repo.

## area/* (24)

| Label | Color | Description |
| --- | --- | --- |
| `area/admin` | `#0075ca` | Admin Studio and /admin pages |
| `area/admin-assistant` | `#0075ca` | AdminAssistant chat, tools and proposals |
| `area/ai-providers` | `#0075ca` | lib/ai-providers.ts provider chain and model fallback |
| `area/api` | `#0075ca` | Next.js API route handlers |
| `area/artwork` | `#0075ca` | Poster, hero and squash artwork generation |
| `area/auth` | `#0075ca` | Admin auth gate, cookies and tokens |
| `area/catalog` | `#0075ca` | Movie catalogue data and validation |
| `area/config` | `#0075ca` | Settings store and environment configuration |
| `area/cron` | `#0075ca` | Scheduled jobs and tott-cron-scheduler |
| `area/data` | `#0075ca` | JSON catalogs and runtime state files |
| `area/dead-links` | `#0075ca` | Dead link detection and reupload repair |
| `area/deploy` | `#0075ca` | Cloudflare Pages, OpenNext and build output |
| `area/hero` | `#0075ca` | Hero slate automation and trailer verifier |
| `area/home` | `#0075ca` | Home rails and section ordering |
| `area/movie-player` | `#0075ca` | Player UX, gestures and keyboard shortcuts |
| `area/movies` | `#0075ca` | Movie detail pages and metadata |
| `area/posters` | `#0075ca` | MoviePosters 4K assets and resolution |
| `area/qwen-bridge` | `#0075ca` | scripts/qwen-bridge.py and Qwen session |
| `area/search` | `#0075ca` | Web search providers and discovery |
| `area/settings` | `#0075ca` | Admin settings UI and persistence |
| `area/testing` | `#0075ca` | Unit, integration and E2E test suites |
| `area/ui` | `#0075ca` | Shared components, styling and navigation |
| `area/upcoming` | `#0075ca` | Next on ToTT planner and release queue |
| `area/workers` | `#0075ca` | Cloudflare Workers bindings and handlers |

## ci/* (8)

| Label | Color | Description |
| --- | --- | --- |
| `ci/actions` | `#1d76db` | .github/workflows automation |
| `ci/codeql` | `#1d76db` | CodeQL code scanning |
| `ci/deploy` | `#1d76db` | Deployment pipeline and pages:build |
| `ci/hero-refresh` | `#1d76db` | update-hero-trailers workflow |
| `ci/lint` | `#1d76db` | ESLint and TypeScript checks |
| `ci/monitor-links` | `#1d76db` | monitor-movie-links workflow |
| `ci/skip-ci` | `#1d76db` | [Skip CI] chore and queue-lock commits |
| `ci/tests` | `#1d76db` | npm test / node:test coverage |

## needs:* (6)

| Label | Color | Description |
| --- | --- | --- |
| `needs:approval` | `#d876e3` | Requires maintainer approval before merge |
| `needs:compliance` | `#d876e3` | Must meet issue/PR standards |
| `needs:issue` | `#d876e3` | Linked issue required |
| `needs:repro` | `#d876e3` | Minimal reproduction required |
| `needs:title` | `#d876e3` | Descriptive title required |
| `needs:verification` | `#d876e3` | Live E2E verification required |

## platform/* (8)

| Label | Color | Description |
| --- | --- | --- |
| `platform/android` | `#5319e7` | Android / mobile browsers |
| `platform/cloudflare-pages` | `#5319e7` | Cloudflare Pages deployment |
| `platform/ios` | `#5319e7` | iOS / Safari |
| `platform/linux` | `#5319e7` | Linux |
| `platform/macos` | `#5319e7` | macOS |
| `platform/render` | `#5319e7` | Render sidecar (qwen-bridge) |
| `platform/windows` | `#5319e7` | Windows / local dev |
| `platform/wsl` | `#5319e7` | Windows Subsystem for Linux |

## priority/* (4)

| Label | Color | Description |
| --- | --- | --- |
| `priority/critical` | `#b60205` | Blocks core site or deployment |
| `priority/high` | `#b60205` | Schedule in the current cycle |
| `priority/low` | `#b60205` | Nice to have when time permits |
| `priority/medium` | `#b60205` | Schedule after high priority work |

## provider/* (9)

| Label | Color | Description |
| --- | --- | --- |
| `provider/copilot` | `#0e8a16` | GitHub / Microsoft Copilot SDK |
| `provider/deepseek` | `#0e8a16` | DeepSeek API adapter |
| `provider/gemini` | `#0e8a16` | Gemini API / OpenAI compatibility |
| `provider/grok` | `#0e8a16` | xAI Grok API |
| `provider/groq` | `#0e8a16` | Groq provider chain |
| `provider/openai-chatgpt` | `#0e8a16` | OpenAI / ChatGPT API |
| `provider/openrouter` | `#0e8a16` | OpenRouter provider |
| `provider/pollinations` | `#0e8a16` | Pollinations keyless fallback |
| `provider/qwen` | `#0e8a16` | Qwen bridge and DashScope |

## severity:* (4)

| Label | Color | Description |
| --- | --- | --- |
| `severity:critical` | `#d93f0b` | Production outage or data loss |
| `severity:high` | `#d93f0b` | Major functionality or security impact |
| `severity:low` | `#d93f0b` | Minor or cosmetic impact |
| `severity:medium` | `#d93f0b` | Moderate user-facing impact |

## standalone (30)

| Label | Color | Description |
| --- | --- | --- |
| `a11y` | `#f143ab` | Accessibility audit or fix |
| `accessibility` | `#f143ab` | Barrier affecting people with disabilities |
| `analytics` | `#ededed` | Usage metrics and reporting |
| `broken-link` | `#d73a4a` | Broken trailer, poster or external link |
| `bug` | `#d73a4a` | Something isn't working |
| `build` | `#fbca04` | Build or bundling failure |
| `cache` | `#ededed` | Caching, stale data or invalidation |
| `dependencies` | `#0366d6` | Pull requests that update a dependency file |
| `design` | `#d876e3` | Visual design or layout work |
| `discussion` | `#7057ff` | Feature request, proposal or open discussion |
| `documentation` | `#0075ca` | Improvements or additions to documentation |
| `duplicate` | `#cfd3d7` | This issue or pull request already exists |
| `enhancement` | `#a2eeef` | New feature or request |
| `error-handling` | `#ededed` | Error paths, retries and fallbacks |
| `good first issue` | `#7057ff` | Good for newcomers |
| `help wanted` | `#008672` | Extra attention is needed |
| `hindi` | `#0e8a16` | Hindi trailers, dubs or language rules |
| `i18n` | `#ededed` | Localization and language handling |
| `invalid` | `#e4e669` | This doesn't seem right |
| `javascript` | `#168700` | Pull requests that update javascript code |
| `mobile` | `#5319e7` | Mobile layout and touch UX |
| `performance` | `#fbca04` | Loading speed, Core Web Vitals or memory |
| `question` | `#d876e3` | Further information is requested |
| `seo` | `#ededed` | Metadata, sitemaps and search visibility |
| `telemetry` | `#ededed` | Logging, traces and observability |
| `ux` | `#d876e3` | User experience and interaction polish |
| `verification` | `#0e8a16` | Requires local or live verification |
| `web-security` | `#b60205` | SSRF, secrets, XSS or auth hardening |
| `wontfix` | `#ffffff` | This will not be worked on |
| `youtube` | `#ff0000` | YouTube embeds, oEmbed and API rules |

## status/* (14)

| Label | Color | Description |
| --- | --- | --- |
| `status/blocked` | `#7057ff` | Work cannot proceed until dependency clears |
| `status/done` | `#7057ff` | Implemented and verified |
| `status/in-progress` | `#7057ff` | Actively being worked on |
| `status/in-review` | `#7057ff` | Ready for or under review |
| `status/needs-design` | `#7057ff` | Design decision required before coding |
| `status/needs-info` | `#7057ff` | More information requested from reporter |
| `status/needs-repro` | `#7057ff` | Reproduction steps not yet confirmed |
| `status/needs-triage` | `#7057ff` | Awaiting initial triage |
| `status/regression` | `#7057ff` | Previously working behaviour broke |
| `status/reproduced` | `#7057ff` | Issue confirmed locally or in production |
| `status/stale` | `#7057ff` | No activity for an extended period |
| `status/triaging` | `#7057ff` | Currently being triaged |
| `status/verified` | `#7057ff` | Verified on live deployment |
| `status/wontfix` | `#7057ff` | Will not be worked on |

## type/* (8)

| Label | Color | Description |
| --- | --- | --- |
| `type/bug` | `#d73a4a` | Something is broken |
| `type/chore` | `#d73a4a` | Maintenance with no user-facing change |
| `type/docs` | `#d73a4a` | Documentation additions or fixes |
| `type/feature` | `#d73a4a` | New behaviour or an improvement |
| `type/perf` | `#d73a4a` | Performance issue or optimization |
| `type/refactor` | `#d73a4a` | Internal restructuring without behaviour change |
| `type/security` | `#d73a4a` | Security hardening or vulnerability |
| `type/support` | `#d73a4a` | Question, setup or account help |
