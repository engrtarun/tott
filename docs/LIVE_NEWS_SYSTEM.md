# Live Hindi News System

Zee5-inspired live news experience at `/live` plus a "News That Matters" rail on
the homepage. The rail is registered in the homepage section order (default
directly below "Popcorn Ready? Hollywood") and can be moved up/down from
`/admin`. Only **Hindi** news channels are included (national, regional Hindi,
and Hindi business).

## How it works

1. **Catalog (`lib/live-channels.ts`)** — 200 Hindi news channels:
   50 pinned broadcaster channel IDs plus 150 curated regional, national and
   Hindi business channels (YouTube channel IDs verified against live/handle
   data; live status rotates during the day). `scripts/discover-live-channels.mjs`
   can still auto-discover additional Hindi news channels from YouTube search;
   the discovery filter excludes other Indian languages and non-news channels.
   Each channel carries a `logo` hotlinked from YouTube's CDN (240px, no local
   logo files in the repo or bundle). `npm run live:verify-logos` checks every
   logo URL returns an `image/*` response; auto-discovery captures the avatar
   from channel search results when available.
   - **Top-channel priority (`lib/live-priority.ts`)** - an explicit ordered
     `TOP_LIVE_CHANNEL_IDS` list (Aaj Tak, ABP News, ABP Live, NDTV India,
     News18 India, India Today, Zee News, Republic Bharat, Times Now Navbharat,
     TV9 Bharatvarsh, India TV, News Nation, News 24, DD News) ranks the top
     broadcasters ahead of the rest across `/live`, the homepage rail,
     `/api/live` and player prev/next order. Every **live** channel sorts
     before every offline channel: top-tier live (in `TOP_LIVE_CHANNEL_IDS`
     order) → other live (catalog order) → top-tier offline → remaining
     offline.
2. **Live ID resolver (`lib/live-resolver.ts`)** — YouTube rotates the video ID
   when a 24x7 broadcast restarts. On each request the resolver reads the
   channel's `/live` tab and accepts a stream only when
   `playabilityStatus.status === "OK"`, `playableInEmbed === true`, and
   `videoDetails.isLive === true`. Results are cached for 3 minutes and seeded
   from `lib/live-seed.ts` so SSR never blocks on 200 network calls.
   - **In-flight dedupe**: concurrent resolutions of the same channel share one
     promise, so double-clicks never fire duplicate YouTube scrapes.
   - **Stale-while-revalidate**: a stale cache hit is returned immediately and
     revalidated in the background. A scrape is bounded to the channel URL plus
     handle fallback (max 2 × 7s, down from 4 × 18s).
   - `refreshLiveFeedBatch(n)` warms up to `n` stale channels round-robin with
     concurrency 3; `getLiveFeed(0)` is a pure snapshot (no network) ordered by
     `sortLiveChannels` so top-tier live channels lead the feed.
   - Thumbnails are derived from the active YouTube video ID at the
     high-quality 1280x720 `maxresdefault` size (keeping the CDN query string);
     resolvers normalise older `hqdefault` seed values to `maxresdefault` too.
   - If `YOUTUBE_API_KEY` is set, single-channel refresh uses the official
     YouTube Data API `search.list` (`eventType=live`).
3. **API (`app/api/live/route.ts`)**
   - `GET /api/live` — instant snapshot of 200 channels, cacheable at the edge
     (`s-maxage=30, stale-while-revalidate=120`). A batch of 4 stale channels is
     refreshed in `after()` once the response has been sent.
   - `GET /api/live?refresh=1` — explicit manual refresh: waits for 4 stale
     channels only (was 12); never used for ordinary clicks/background polls.
   - `GET /api/live?channel=<id|UC…>` — instant single-channel snapshot, SWR.
   - `GET /api/live?channel=<id|UC…>&refresh=1` — force-resolve one channel.
   - `GET /api/live?discover=1[&limit=N]` — re-run auto-discovery in memory
     (requires cron secret or admin session; defaults to the full 200 catalog,
     lower `limit` for a quick probe).
   - `GET /api/live/related?id=<id|UC…>&limit=10` — mixed "More like this"
     candidates for a live channel: similar news channels (hydrated with their
     live stream so a click swaps in place) plus movie suggestions matched to
     the channel's region and current bulletin topics.
4. **Player (`components/live/LivePlayer.tsx` + `LiveNews.tsx`)**
   - Cards use a **16:9 (`aspect-video`)** broadcast frame with a `LIVE` pill,
     pulsing dot and a channel brand band with the real channel logo (lazy
     remote CDN image, initials fallback on error or missing URL). The same
     logo appears in the player top bar and on suggested news cards.
     - `LiveThumbnail` builds the 1280x720 `maxresdefault` YouTube thumbnail
       from the video ID (or existing YouTube link) and automatically falls
       back to `hqdefault` on image error, then to the channel-logo tile if both
       fail. YouTube's 120x90 gray placeholder image is rejected by a natural
       size check (`isUsableLiveThumbnailSize`, requires at least 320x180) so
       stale seed IDs never render as gray dots. When a live card has no usable
       thumbnail, the client force-refreshes that single channel once via
       `/api/live?channel=<id>&refresh=1` and merges the fresh live ID and
       thumbnail into the feed.
     - Offline cards show an animated **OFFLINE** badge (GSAP pulsing dot +
       sheen, disabled for `prefers-reduced-motion`) instead of the old static
       `RECONNECT` pill.
     - The homepage rail renders **all currently live channels** in priority
       order (no 20-card cap; falling back to the full visible list if nothing
       is live), while `/live` renders all 200 with every live channel first,
       then offline channels, plus category filters + search across channel
       names and states. Cards keep a 16:9 frame and use larger responsive
       sizes: 2 columns on phones, 3 at `sm`/`md`, 4 at `lg` and 5 at `xl` on
       `/live`; the rail cards grow from 172px to 252px across breakpoints.
   - **Only one player is ever mounted** — all other cards are lightweight
     images. Hovering/pressing a card warms the YouTube IFrame API script.
   - Clicking a channel mounts the Arc-style live player **immediately** with
     the known video ID (no spinner-before-iframe gate). A background, non-forced
     `/api/live?channel=…` request reconciles the ID and only swaps the stream if
     YouTube rotated it. For channels without a seeded stream yet, the player
     auto-probes once via the forced single-channel endpoint while showing the
     connecting spinner instead of falsely reporting the channel offline.
   - Playback uses the YouTube IFrame API with `controls: 0` and
     `pointer-events: none` on the iframe, wrapped in TOTT's own chrome: custom
     top bar (channel, LIVE pill, refresh, mute — no external YouTube redirect
     button), custom bottom
     bar (volume, Prev / Play-Pause / Next, fullscreen), keyboard shortcuts
     (`Esc`, `Space`/`K`, `M`, `F`), error/offline overlays with retry, and
     automatic ID refresh on player error.
   - Prev/Next reuses the same player overlay and swaps the stream in place.
   - Background poll every 5 minutes (only while the tab is visible and the
     player is closed) uses the non-forced snapshot endpoint.
5. **"More like this" recommendations (`lib/live-recommendations.ts`)**
   - **Static similarity (server, browser-safe):**
     - News channels are scored by broadcaster network (TV9, News18, ABP, DD,
       Tak, 4PM, …), same region (`+0.32`) or neighbouring Hindi-belt state,
       category, extracted Hindi/English topics (politics, business, crime,
       weather, war, religion, etc. from channel name + current live title) and
       name-token overlap; top-tier channels break equal-similarity ties first.
       Each card gets a human-readable reason such as
       `Same network · TV9` or `Rajasthan · Regional news`.
     - Movies are matched through news topic → genre/tag/keyword affinity (crime
       news → crime thrillers, business news → money dramas, weather → survival
       thrillers, war → war/action, religion → mythology/family, etc.) plus
       regional flavour (Haryana → Haryanvi movies, Rajasthan → royal/historical
       dramas, Bihar–Jharkhand → power & family dramas, Himachal → family &
       mountain stories). Results interleave 2 news : 1 movie.
   - **Contextual bandit (client, simplebandit):** `useLiveRecommendations`
     re-ranks the server slate with `rankLiveRelated` using:
     local live watch history (channels opened, stored under
     `tott-live-rec-history-v1`), movie taste tags from IndexedDB watch history,
     and serialized bandit state (`tott-live-rec-bandit-v1`).
   - **Feedback:** clicking a news card swaps the stream in place and trains the
     bandit (`accept`); clicking a movie card opens `/movie/[id]`; "Not
     interested" (X) hides the card for that channel and trains a rejection
     (`tott-live-rec-feedback-v1`). The UI surfaces this mixed rail under the
     live player as "More like this · Similar news + movies".

## Maintenance commands

```bash
npm run live:refresh         # re-resolve active live video IDs for the current catalog
npm run live:discover        # auto-discover Hindi news channels + regenerate catalog and seed
npm run live:verify-logos    # verify all 200 remote channel logo URLs return images
```

Freshness loop: GitHub Actions workflow
`.github/workflows/warm-live-news.yml` runs every 6 hours (and on manual
dispatch) against `${TOTT_SITE_URL}/api/live?refresh=1` in 50 rolling
4-channel batches, keeping production caches warm without committing to `main`
(the repository ruleset forbids direct pushes from Actions). On the request
path, `/api/live`, the homepage and `/live` schedule `after()` background
batches to keep warm isolates current. `lib/live-seed.ts` is committed seed
data refreshed manually with `npm run live:refresh` and shipped through a PR
when cold-start seed values need updating. Optional `YOUTUBE_API_KEY` enables
the official API path for single-channel refreshes (100 quota units/call).

## Local testing note

Open the app via **`http://localhost:<port>`**, not `http://127.0.0.1:<port>`.
YouTube serves "This video is unavailable" when the embedding page's Referer is
an IP literal such as `127.0.0.1`; the same embed plays normally from
`localhost` or any real domain. Use `npm run live:refresh` to re-resolve IDs if a
broadcast rotated.

## Screenshots

- `docs/screenshots/home-top-with-live-rail.png` - homepage: hero + "News That Matters" rail (screenshot from before the rail became admin-orderable).
- `docs/screenshots/home-live-rail.png` - the homepage live rail (older top-20 screenshot; the rail now shows all live channels).
- `docs/screenshots/live-page.png` - `/live` page grid.
- `docs/screenshots/live-player.png` - single embedded player playing Aaj Tak live.
