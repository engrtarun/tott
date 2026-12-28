import type { Metadata } from 'next';
import Link from 'next/link';
import DocsArticle from '@/components/docs/DocsArticle';
import DocsPager from '@/components/docs/DocsPager';
import { DOCS_TOC } from '@/lib/docs';

export const metadata: Metadata = {
  title: 'Documentation',
  description:
    'How TOTT works: playback, live news, search, device install, admin tools and architecture.',
};

export default function DocsPage() {
  return (
    <DocsArticle toc={DOCS_TOC}>
      <header className="docs-hero">
        <p className="docs-breadcrumb">
          <span>Docs</span>
          <span aria-hidden="true">/</span>
          <span>Documentation</span>
        </p>
        <h1 className="docs-title">Documentation</h1>
        <p className="docs-lead">
          TOTT is a fast catalog for movies, web series, anime and 200+ live
          Hindi news channels. This guide covers playback, discovery, the
          installed app, admin tooling and the way the project is put together.
        </p>
        <div className="docs-meta-row">
          <span>Updated December 2026</span>
          <span>10 sections</span>
          <span>About 10 min read</span>
        </div>
      </header>

      <h2 id="overview">Overview</h2>
      <p>
        TOTT keeps two worlds on one dark surface: an on-demand catalog for
        movies and series, and a live news guide for Hindi channels. Both share
        the same search, navigation and player shell, so moving between a film
        and a news bulletin never feels like changing sites.
      </p>
      <ul className="docs-cards">
        <li>
          <Link href="#live-news" className="docs-card">
            <span className="docs-card-title">Watch live news</span>
            <span className="docs-card-desc">
              200 channels, real logos, a learning related rail and a player
              built for broadcast.
            </span>
          </Link>
        </li>
        <li>
          <Link href="#playing" className="docs-card">
            <span className="docs-card-title">Learn the shortcuts</span>
            <span className="docs-card-desc">
              Every keyboard control for ArcPlayer and LivePlayer in one table.
            </span>
          </Link>
        </li>
        <li>
          <Link href="#install" className="docs-card">
            <span className="docs-card-title">Install the app</span>
            <span className="docs-card-desc">
              Add TOTT to your home screen or desktop as a progressive web app.
            </span>
          </Link>
        </li>
        <li>
          <Link href="#admin" className="docs-card">
            <span className="docs-card-title">Open the control room</span>
            <span className="docs-card-desc">
              Admin studio, read-only AdminAssistant and the automation chain.
            </span>
          </Link>
        </li>
      </ul>

      <h3>What you can watch</h3>
      <ul>
        <li>
          <strong>Movies:</strong> the bundled catalog plus titles published
          from the admin studio, browsable by category and page.
        </li>
        <li>
          <strong>Web series and anime:</strong> the same catalog surfaces with
          dedicated category pages and curated rails.
        </li>
        <li>
          <strong>Live news:</strong> 200 unique Hindi news channels at{' '}
          <Link href="/live">/live</Link>, sorted with major networks first.
        </li>
        <li>
          <strong>4K, HDR and Top IMDb:</strong> curated category pages for
          higher-quality prints and well-rated titles.
        </li>
      </ul>
      <div className="docs-callout">
        <p>
          <strong>No account needed.</strong> Browsing, search and playback are
          open to every visitor. Only the admin studio asks for a password.
        </p>
      </div>

      <h2 id="playing">Playing &amp; shortcuts</h2>
      <p>
        Movie detail pages live at <code>/movie/[id]</code> and open in{' '}
        <strong>ArcPlayer</strong>, a controlled player with custom chrome on
        top. Live channels use <strong>LivePlayer</strong> with the same dark
        controls around a controlled iframe.
      </p>

      <h3>ArcPlayer keyboard shortcuts</h3>
      <div className="docs-table-wrap">
        <table>
          <thead>
            <tr>
              <th>Keys</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <kbd>Space</kbd> or <kbd>K</kbd>
              </td>
              <td>Play or pause</td>
            </tr>
            <tr>
              <td>
                <kbd>&larr;</kbd> / <kbd>&rarr;</kbd>
              </td>
              <td>Seek 5 seconds back or forward</td>
            </tr>
            <tr>
              <td>
                <kbd>J</kbd> / <kbd>L</kbd>
              </td>
              <td>Seek 10 seconds back or forward</td>
            </tr>
            <tr>
              <td>
                <kbd>M</kbd>
              </td>
              <td>Mute or unmute</td>
            </tr>
            <tr>
              <td>
                <kbd>F</kbd>
              </td>
              <td>Enter or leave fullscreen</td>
            </tr>
            <tr>
              <td>
                <kbd>T</kbd>
              </td>
              <td>Switch theatre mode or mini player</td>
            </tr>
            <tr>
              <td>
                <kbd>I</kbd>
              </td>
              <td>Toggle the mini player</td>
            </tr>
            <tr>
              <td>
                <kbd>C</kbd>
              </td>
              <td>Toggle captions</td>
            </tr>
            <tr>
              <td>
                <kbd>Shift</kbd> + <kbd>N</kbd> / <kbd>P</kbd>
              </td>
              <td>Next or previous title</td>
            </tr>
            <tr>
              <td>
                <kbd>,</kbd> / <kbd>.</kbd>
              </td>
              <td>Step one frame back or forward while paused</td>
            </tr>
            <tr>
              <td>
                <kbd>&lt;</kbd> / <kbd>&gt;</kbd>
              </td>
              <td>Slow down or speed up playback</td>
            </tr>
            <tr>
              <td>
                <kbd>0</kbd> to <kbd>9</kbd>
              </td>
              <td>Jump to 0% through 90% of the video</td>
            </tr>
            <tr>
              <td>
                <kbd>Home</kbd> / <kbd>End</kbd>
              </td>
              <td>Jump to the start or end</td>
            </tr>
            <tr>
              <td>
                <kbd>?</kbd>
              </td>
              <td>Open the shortcut sheet</td>
            </tr>
            <tr>
              <td>
                <kbd>Esc</kbd>
              </td>
              <td>
                Close sheets, leave fullscreen, then close the player
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        Press <kbd>?</kbd> inside the player to see the same list without
        leaving the movie.
      </p>

      <h3>LivePlayer controls</h3>
      <div className="docs-table-wrap">
        <table>
          <thead>
            <tr>
              <th>Keys</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <kbd>Space</kbd> or <kbd>K</kbd>
              </td>
              <td>Play or pause</td>
            </tr>
            <tr>
              <td>
                <kbd>M</kbd>
              </td>
              <td>Mute or unmute</td>
            </tr>
            <tr>
              <td>
                <kbd>F</kbd>
              </td>
              <td>Enter or leave fullscreen</td>
            </tr>
            <tr>
              <td>
                <kbd>Esc</kbd>
              </td>
              <td>Close the player</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        Around the video, a top bar carries the channel badge and an ON AIR
        signal. The bottom bar holds play, volume, previous and next channel,
        fullscreen and a direct YouTube link. Volume is remembered between
        sessions. Loading, buffering, offline and failed-response states each
        have their own clear overlay.
      </p>

      <h2 id="live-news">Live news</h2>
      <p>
        <Link href="/live">/live</Link> holds 200 unique Hindi news channels.
        Every channel carries a real logo, a 16:9 card and enough metadata for
        the resolver and the recommendation rail to do their jobs.
      </p>

      <h3>How a channel plays</h3>
      <ol>
        <li>
          The catalog entry identifies the channel and its YouTube source.
        </li>
        <li>
          The server resolves the stream through{' '}
          <code>lib/live-resolver.ts</code> using a stale-while-revalidate
          cache.
        </li>
        <li>
          Resolved URLs stay warm for three minutes. Stale entries still return
          immediately while a fresh answer is fetched in the background.
        </li>
        <li>
          In-flight lookups are deduplicated, and batch refresh runs with a
          concurrency of three.
        </li>
      </ol>
      <p>
        <code>/api/live</code> responds with <code>s-maxage=30</code> and{' '}
        <code>stale-while-revalidate=120</code>. After the response is sent,{' '}
        <code>after()</code> warms a small batch of stale channels, and a
        scheduled workflow keeps the seed fresh every six hours.
      </p>

      <h3>The channel guide</h3>
      <ul>
        <li>
          <strong>16:9 cards:</strong> up to five columns on wide screens and
          two on a phone, with thumbnails that request the largest frame first
          and step down when it is not ready.
        </li>
        <li>
          <strong>Top channels first:</strong> Aaj Tak, ABP News, ABP Live,
          NDTV India, News18 India, India Today, Zee News and peers lead the
          list through <code>lib/live-priority.ts</code>.
        </li>
        <li>
          <strong>Related rail:</strong> similarity comes from category,
          region, network and Hindi or English topic keywords in{' '}
          <code>lib/live-discovery.ts</code>. Cards show a match percentage and
          a short reason.
        </li>
        <li>
          <strong>Learning loop:</strong> clicks, skips and dismissals stay in
          this browser. A contextual bandit balances proven hits with new
          picks, and <code>GET /api/live/related</code> supplies Up next and
          dismiss actions.
        </li>
        <li>
          <strong>Logos:</strong> real channel logos load lazily from YouTube
          image hosts with no-referrer. A broken image falls back to channel
          initials and an accent colour.
        </li>
        <li>
          <strong>Thumbnail guard:</strong> YouTube placeholder frames under
          the usable size are rejected before they reach a card, walking the
          fallback chain to a branded tile.
        </li>
        <li>
          <strong>Quiet offline state:</strong> offline cards show an animated
          OFFLINE badge that becomes static under{' '}
          <code>prefers-reduced-motion</code>. A single channel can refresh
          without reloading the page.
        </li>
      </ul>

      <h2 id="search">Search &amp; rails</h2>
      <p>
        Press <kbd>Ctrl</kbd> + <kbd>K</kbd> or <kbd>Cmd</kbd> + <kbd>K</kbd>{' '}
        anywhere to open the full-screen search overlay, or use the search
        icon in the header. Inside ArcPlayer, <kbd>/</kbd> opens search too.
      </p>
      <ul>
        <li>
          Results search the bundled catalog and MongoDB-published movies
          through <code>/api/search</code>, with recent searches kept locally
          in your browser.
        </li>
        <li>
          Opening search hides the home rails underneath until the overlay
          closes, so the page never shows two competing lists.
        </li>
        <li>
          The overlay is GSAP-driven and closes with <kbd>Esc</kbd>. Its
          input is focused automatically when it opens.
        </li>
      </ul>

      <h3>Home rails</h3>
      <p>
        The home page opens with a hero carousel of official YouTube trailers,
        then live news, News That Matters and the rest of the catalog rails.
        Hiding search clears the overlay and restores the page exactly where it
        was.
      </p>

      <h2 id="home">The home page</h2>
      <p>
        The home page is assembled from a section registry rather than a fixed
        template. Live news, News That Matters, category rails and paginated
        listings at <code>/page/[n]</code> all read from the same catalog.
      </p>

      <h3>Home section registry</h3>
      <p>
        Reorderable sections are registered in{' '}
        <code>lib/home-sections.ts</code>, which gives every rail a stable id
        and a default position. In the{' '}
        <Link href="/admin">admin studio</Link>, Up and Down controls save a
        new order. When a later release adds a section, saved order is merged
        with the registry so the new section is never silently dropped.
      </p>

      <h3>Hero trailers</h3>
      <p>
        The current hero lineup lives at <code>hero_trailers/current</code> in
        MongoDB when <code>MONGODB_URI</code> is configured. Without MongoDB,
        runtime state can live in small JSON files in the GitHub repository
        through <code>GITHUB_TOKEN</code> and <code>GITHUB_REPO</code>. The
        bundled <code>data/hero-trailers.json</code> remains as seed and
        fallback.
      </p>

      <h2 id="install">Install the app</h2>
      <p>
        TOTT is a progressive web app with a web manifest at{' '}
        <code>/manifest.webmanifest</code>, a registered service worker and an
        install button in the header that uses the browser prompt when one is
        available.
      </p>
      <ol>
        <li>
          Open TOTT in Chrome, Edge or another installable browser.
        </li>
        <li>
          Choose <strong>Install app</strong> in the address bar or from the
          browser menu. The header <strong>Install</strong> button triggers the
          same prompt when the browser offers it.
        </li>
        <li>
          On Android, pick <strong>Add to Home screen</strong>. On iOS Safari,
          tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.
        </li>
      </ol>
      <p>
        The installed app opens in its own window with the TOTT icon and a
        black status bar. The service worker caches the app shell on load;
        video playback still needs a network connection.
      </p>

      <h3>Updating</h3>
      <p>
        A new deployment is picked up when the installed app reloads. If a page
        looks stale after a release, close and reopen the app.
      </p>

      <h2 id="admin">Admin &amp; automation</h2>
      <p>
        The <Link href="/admin">admin studio</Link> is gated by{' '}
        <code>ADMIN_PASSWORD</code> and a signed eight-hour session cookie
        using <code>ADMIN_SESSION_SECRET</code>. It manages the catalog,
        artwork, the hero lineup, the home layout and release notes.
      </p>

      <h3>AdminAssistant</h3>
      <p>
        <code>/admin/assistant</code> is a read-only mission-control chat. Its
        rule is simple: look first, answer second. It can inspect the project
        and the catalog, and it cannot edit production data.
      </p>
      <ul>
        <li>
          <strong>Project tools:</strong> <code>project_map</code>,{' '}
          <code>read_file</code>, <code>search_code</code>.
        </li>
        <li>
          <strong>Catalog tools:</strong> <code>db_overview</code>,{' '}
          <code>list_movies</code>, <code>get_movie</code>,{' '}
          <code>get_catalog_stats</code>.
        </li>
        <li>
          <strong>Operations tools:</strong> <code>get_settings</code>,{' '}
          <code>get_health</code>, <code>get_activity</code>.
        </li>
        <li>
          <strong>Transparency:</strong> every answer exposes its tool trace
          and the context sent to the model, plus the active provider pill.
        </li>
      </ul>

      <h3>Trailer automation</h3>
      <p>
        The automation chain in <code>/admin/automation</code> tries providers
        in order: OpenRouter, Qwen, Groq, Gemini, Grok. Deterministic
        search-and-rules logic always runs last. Provider keys pasted in the
        admin panel are encrypted with <code>SETTINGS_SECRET</code> (falling
        back to <code>ADMIN_SESSION_SECRET</code>); environment keys act as
        fallbacks. Scheduled runs use <code>CRON_SECRET</code> or{' '}
        <code>SCHEDULER_SECRET</code>.
      </p>

      <h3>Health and layout</h3>
      <ul>
        <li>
          <code>/admin/health</code> shows freshness, heartbeat age and
          outcomes for automated runs.
        </li>
        <li>
          News That Matters and other rails are reordered from the studio
          without touching the component tree.
        </li>
        <li>
          Live channel seeds, thumbnails, priority order and live recommendations
          are managed through the admin routes under <code>/api/live</code> and{' '}
          <code>/api/admin</code>.
        </li>
      </ul>

      <h2 id="architecture">Architecture</h2>
      <p>
        TOTT is a Next.js App Router project with React 19, TypeScript and
        Tailwind CSS 4, deployed on Cloudflare through OpenNext.
      </p>
      <div className="docs-table-wrap">
        <table>
          <thead>
            <tr>
              <th>Layer</th>
              <th>Where it lives</th>
              <th>What it does</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <strong>Pages</strong>
              </td>
              <td>
                <code>app/</code>
              </td>
              <td>
                Home, pagination, movie details, live TV, admin, docs and route
                handlers under <code>app/api/</code>.
              </td>
            </tr>
            <tr>
              <td>
                <strong>UI</strong>
              </td>
              <td>
                <code>components/</code>
              </td>
              <td>
                Header, Footer, ArcPlayer, LivePlayer, AdminAssistant, search
                overlay and the docs shell.
              </td>
            </tr>
            <tr>
              <td>
                <strong>Domain logic</strong>
              </td>
              <td>
                <code>lib/</code>
              </td>
              <td>
                Live resolver, discovery and related rails, home sections, live
                catalog, priority lists and thumbnail checks.
              </td>
            </tr>
            <tr>
              <td>
                <strong>Data</strong>
              </td>
              <td>MongoDB or JSON</td>
              <td>
                Admin-published titles and runtime state in MongoDB; bundled
                catalog in <code>data/youtube-movies.json</code>; GitHub JSON
                fallback for automation state.
              </td>
            </tr>
            <tr>
              <td>
                <strong>Deploy</strong>
              </td>
              <td>Cloudflare + OpenNext</td>
              <td>
                Pages and API routes run on Cloudflare; static artwork and PWA
                assets ship from the same origin.
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3>Project map</h3>
      <pre>
        <code>{`app/
  page.tsx                 Home page, hero and rails
  page/[n]/                Paginated listings
  movie/[id]/              Movie detail and ArcPlayer
  live/                    Live news catalog
  admin/                   Admin studio, assistant and automation
  api/                     Route handlers
  docs/                    This documentation
components/
  Header.tsx               Site navigation and search trigger
  player/ArcPlayer.tsx     Main video player
  live/LivePlayer.tsx      Live channel player
  docs/                    Documentation shell and story
lib/
  live-resolver.ts         Stream resolution and cache
  live-discovery.ts        Related-channel ranking
  home-sections.ts         Home rail registry
`}</code>
      </pre>

      <h2 id="environment">Environment</h2>
      <p>
        Copy <code>.env.example</code> to <code>.env.local</code> and set only
        what you need. The catalog browses without any variables; admin and
        automation features tell you when a required value is missing.
      </p>
      <div className="docs-table-wrap">
        <table>
          <thead>
            <tr>
              <th>Variable</th>
              <th>Purpose</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <code>MONGODB_URI</code>
              </td>
              <td>
                MongoDB Atlas connection for admin-published movies and runtime
                state. Without it, admin endpoints return{' '}
                <code>503 - database not configured</code> unless GitHub storage
                is configured.
              </td>
            </tr>
            <tr>
              <td>
                <code>GITHUB_TOKEN</code>, <code>GITHUB_REPO</code>
              </td>
              <td>
                Optional GitHub storage for the hero lineup, run history, locks
                and saved keys when MongoDB is absent. Needs Contents read and
                write. Optional: <code>GITHUB_BRANCH</code>,{' '}
                <code>GITHUB_STATE_PATH</code>.
              </td>
            </tr>
            <tr>
              <td>
                <code>YOUTUBE_API_KEY</code>
              </td>
              <td>
                Official YouTube Data API v3 key, strongly recommended in
                production to avoid 429 responses. Falls back to scraping
                without it.
              </td>
            </tr>
            <tr>
              <td>
                <code>ADMIN_PASSWORD</code>, <code>ADMIN_SESSION_SECRET</code>
              </td>
              <td>Admin login and the signed eight-hour session cookie.</td>
            </tr>
            <tr>
              <td>
                <code>SETTINGS_SECRET</code>
              </td>
              <td>
                Encrypts provider keys saved in the admin panel; falls back to{' '}
                <code>ADMIN_SESSION_SECRET</code>.
              </td>
            </tr>
            <tr>
              <td>
                <code>OPENROUTER_API_KEY</code>, <code>QWEN_API_KEY</code>,{' '}
                <code>GROQ_API_KEY</code>, <code>GEMINI_API_KEY</code>,{' '}
                <code>XAI_API_KEY</code>
              </td>
              <td>
                Optional fallback keys for the automation chain.{' '}
                <code>QWEN_API_KEY</code> can be replaced by{' '}
                <code>DASHSCOPE_API_KEY</code>.
              </td>
            </tr>
            <tr>
              <td>
                <code>TMDB_READ_ACCESS_TOKEN</code>,{' '}
                <code>OMDB_API_KEY</code>
              </td>
              <td>
                TMDB proxy and poster metadata; OMDb autofill and secondary
                poster source.
              </td>
            </tr>
            <tr>
              <td>
                <code>CRON_SECRET</code>, <code>SCHEDULER_SECRET</code>
              </td>
              <td>Bearer tokens for scheduled automation endpoints.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="docs-callout">
        <p>
          <strong>Keep secrets out of git.</strong> Set production values with{' '}
          <code>npx wrangler secret put &lt;NAME&gt;</code> and never paste real
          keys into issues, commits or docs.
        </p>
      </div>

      <h2 id="contributing">Contributing</h2>
      <p>
        Every change follows the repository issue-first workflow. No issue, no
        work, no exceptions.
      </p>
      <ol>
        <li>
          <strong>Find or open an issue.</strong> Search open and closed issues
          first. Reuse a matching issue or open one with concrete context and
          checkable acceptance criteria.
        </li>
        <li>
          <strong>Create a branch.</strong> Use{' '}
          <code>&lt;type&gt;/issue-&lt;number&gt;-&lt;short-description&gt;</code>
          , for example <code>feature/issue-32-docs-whatsnew</code>.
        </li>
        <li>
          <strong>Keep the diff focused.</strong> Change only what the linked
          issue needs and leave unrelated dirty files alone.
        </li>
        <li>
          <strong>Verify.</strong> Run tests, typecheck, ESLint on changed files
          and a build for user-facing work.
        </li>
        <li>
          <strong>Open a pull request.</strong> Reference the issue with{' '}
          <code>Closes #N</code> or <code>Refs #N</code>, apply orthogonal
          labels and a milestone, and pass the Issue &amp; label gate.
        </li>
      </ol>

      <h3>Local checks</h3>
      <pre>
        <code>{`npm install
npm run dev
npm test
npx tsc --noEmit
npx eslint components/Header.tsx app/docs components/docs lib/docs.ts
npm run build`}</code>
      </pre>

      <h3>Editing these docs</h3>
      <p>
        Page content lives in <code>app/docs/page.tsx</code>. Navigation and
        section metadata live in <code>lib/docs.ts</code>. Release story beats
        live in <code>lib/docs.ts</code> and render through{' '}
        <code>app/docs/whatsnew/page.tsx</code>. Keep both the sidebar in{' '}
        <code>DOCS_NAV</code> and the on-this-page outline in{' '}
        <code>DOCS_TOC</code> in sync when you add a section.
      </p>

      <DocsPager next={{ href: '/docs/whatsnew', title: "What's New" }} />
    </DocsArticle>
  );
}
