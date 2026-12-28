export type DocsNavLink = {
  title: string;
  href: string;
  badge?: string;
};

export type DocsNavGroup = {
  title: string;
  items: DocsNavLink[];
};

export type TocItem = {
  id: string;
  label: string;
};

export type StoryRef = {
  kind: "Issue" | "PR";
  number: number;
  href: string;
};

export type StoryBeat = {
  id: string;
  scene: string;
  title: string;
  body: string[];
  details: string[];
  refs: StoryRef[];
};

export type StoryAct = {
  id: string;
  act: string;
  title: string;
  lede: string;
  beats: StoryBeat[];
};

export type NextItem = {
  number: number;
  title: string;
  note: string;
  href: string;
};

const issueUrl = (number: number) =>
  `https://github.com/engrtarun/tott/issues/${number}`;
const prUrl = (number: number) =>
  `https://github.com/engrtarun/tott/pull/${number}`;

const issue = (number: number): StoryRef => ({
  kind: "Issue",
  number,
  href: issueUrl(number),
});
const pr = (number: number): StoryRef => ({
  kind: "PR",
  number,
  href: prUrl(number),
});

export const DOCS_NAV: DocsNavGroup[] = [
  {
    title: "Getting started",
    items: [
      { title: "Overview", href: "/docs" },
      { title: "Playing & shortcuts", href: "/docs#playing" },
      { title: "Live news", href: "/docs#live-news" },
    ],
  },
  {
    title: "Explore",
    items: [
      { title: "Search & rails", href: "/docs#search" },
      { title: "The home page", href: "/docs#home" },
      { title: "Install the app", href: "/docs#install" },
      { title: "Admin & automation", href: "/docs#admin" },
    ],
  },
  {
    title: "Reference",
    items: [
      { title: "Architecture", href: "/docs#architecture" },
      { title: "Environment", href: "/docs#environment" },
      { title: "Contributing", href: "/docs#contributing" },
    ],
  },
  {
    title: "Release notes",
    items: [
      { title: "What's New", href: "/docs/whatsnew", badge: "Story" },
    ],
  },
];

export const DOCS_TOC: TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "playing", label: "Playing & shortcuts" },
  { id: "live-news", label: "Live news" },
  { id: "search", label: "Search & rails" },
  { id: "home", label: "The home page" },
  { id: "install", label: "Install the app" },
  { id: "admin", label: "Admin & automation" },
  { id: "architecture", label: "Architecture" },
  { id: "environment", label: "Environment" },
  { id: "contributing", label: "Contributing" },
];

export const WHATS_NEW_ACTS: StoryAct[] = [
  {
    id: "act-player",
    act: "Act I",
    title: "The seven-second wait",
    lede: "Live news was playing inside someone else's player. The fix started with taking the controls back.",
    beats: [
      {
        id: "scene-player",
        scene: "Scene 1 · Home page · 9:42 PM",
        title: "A player that belongs to the page",
        body: [
          "A Hindi news channel loads in the middle of a movie night. The old embed answered with YouTube's own controls, its own end screen and an open door back to YouTube. When a stream went down, the card could only shrug.",
          "The new Arc-style LivePlayer keeps the video but owns everything around it. A dark top bar carries the channel badge and an ON AIR signal. A bottom bar carries play, volume, previous and next channel, fullscreen and a direct YouTube link for anyone who wants it.",
        ],
        details: [
          "Controlled iframe with custom chrome, so the page decides what is visible.",
          "Clear overlays for loading, buffering, offline streams and failed API responses.",
          "Keyboard controls: Esc closes, Space or K plays and pauses, M mutes, F goes fullscreen.",
          "Volume is remembered between sessions. The same player powers the home rail and /live.",
        ],
        refs: [issue(12), pr(15)],
      },
      {
        id: "scene-streams",
        scene: "Scene 2 · Server room · 3:00 AM",
        title: "The stream is already resolved",
        body: [
          "A live channel should feel instant, but finding a working stream means asking YouTube. Doing that after every click made the player wait before it could even show a thumbnail.",
          "Live resolution now runs once and is shared. In-flight lookups are deduplicated, results stay warm for three minutes and stale entries are returned immediately while a fresh answer is fetched in the background.",
        ],
        details: [
          "Stale-while-revalidate cache in lib/live-resolver.ts; scrape capped at 7 seconds and 2 URLs.",
          "Batch refresh runs with concurrency 3, while /api/live ships with s-maxage=30 and stale-while-revalidate=120.",
          "After the page responds, after() warms a small stale batch. A workflow keeps the seed fresh every 6 hours.",
        ],
        refs: [issue(13), pr(15)],
      },
    ],
  },
  {
    id: "act-channels",
    act: "Act II",
    title: "Two hundred channels, one guide",
    lede: "A grid is not a channel guide. The next four releases made the live shelf feel like television, not a list of links.",
    beats: [
      {
        id: "scene-catalog",
        scene: "Scene 3 · Channel grid · 11:15 AM",
        title: "From 50 to 200, with a guide that learns",
        body: [
          "The Hindi news catalog grew from 50 channels to 200 unique channels. A larger grid creates a new problem: where does a viewer go after the channel they picked?",
          "The answer was a recommendation rail inside the player. It reads similarity signals from the current channel and mixes them with a simple contextual bandit that remembers what this browser clicked, skipped and dismissed.",
        ],
        details: [
          "lib/live-discovery.ts scores related news by category, region, network and topic keywords in Hindi and English.",
          "localStorage keeps history, clicks and not-interested signals; simplebandit balances known hits with new picks.",
          "GET /api/live/related feeds the in-player \"More like this\" rail with match percentage, reason, Up next and dismiss.",
        ],
        refs: [issue(18), pr(19)],
      },
      {
        id: "scene-logos",
        scene: "Scene 4 · Channel card · 11:48 AM",
        title: "Logos that look like the channel",
        body: [
          "Initials in a coloured square are fine for a prototype. They are not what a viewer scans for when ten news channels share a two-column grid on a phone.",
          "Every channel entry now carries a real logo URL hosted on YouTube's image CDN. Nothing is downloaded into the repository and no local logo assets are shipped.",
        ],
        details: [
          "All 200 live channels include an optional logo URL, loaded lazily with no-referrer.",
          "A broken image falls back to the channel initials and accent colour instead of an empty box.",
          "The same logo passes through the player header, channel rail and recommendation cards.",
        ],
        refs: [issue(24), pr(25)],
      },
      {
        id: "scene-cards",
        scene: "Scene 5 · Living room screen · 2:10 PM",
        title: "Sixteen by nine, and the channels people actually watch",
        body: [
          "News is broadcast in 16:9. The cards were not. On a wide screen the grid showed tall rectangles with cropped anchors; on a phone it showed fewer channels than it needed to.",
          "Cards switched to aspect-video and a denser responsive grid. Thumbnails ask for the highest available frame first and step down cleanly when YouTube has not rendered it yet.",
        ],
        details: [
          "16:9 cards: up to five columns on wide screens and two on mobile.",
          "Thumbnail chain goes maxresdefault to hqdefault, then a branded channel tile if both fail.",
          "A top-channel priority list keeps Aaj Tak, ABP News, ABP Live, NDTV India, News18 India, India Today, Zee News and peers first.",
          "The redundant Open on YouTube redirect button was removed from live cards.",
        ],
        refs: [issue(26), pr(27)],
      },
      {
        id: "scene-heal",
        scene: "Scene 6 · Late bulletin · 10:30 PM",
        title: "Thumbnails that heal themselves",
        body: [
          "Some YouTube thumbnails came back as a 120 by 90 grey placeholder. It passed every image check and looked like a bug on the page. The offline state had the same problem in reverse: a red RECONNECT button was doing too much shouting for a stream that was simply resting.",
          "Thumbnails now reject anything under the usable size and walk down the fallback chain. Offline cards carry a quieter animated OFFLINE badge. The home rail also stopped cutting the live list at twenty.",
        ],
        details: [
          "Size guard rejects YouTube's small placeholder before it reaches a card.",
          "Single-channel auto-refresh and a refreshed seed keep streams healthy without a full page reload.",
          "The live-first sort keeps priority order, and the home rail now shows every live channel.",
          "Animated OFFLINE badge uses GSAP and turns into a static badge under prefers-reduced-motion.",
        ],
        refs: [issue(28), pr(29)],
      },
    ],
  },
  {
    id: "act-front-page",
    act: "Act III",
    title: "The front page",
    lede: "One small release, one big change in who gets to decide what sits where on the home screen.",
    beats: [
      {
        id: "scene-news-matters",
        scene: "Scene 7 · Admin studio · 6:05 PM",
        title: "News That Matters, in your order",
        body: [
          "News That Matters used to live in a fixed slot. If a big story broke, the editor still had to edit code to give it a better seat.",
          "The section joined the home page registry, which means the admin studio now controls its position. Order is saved, merged with defaults when new sections ship and hidden while a visitor is searching.",
        ],
        details: [
          "Registration in HOME_SECTIONS gives the rail a stable id and default position.",
          "Admin Up and Down controls persist the order without touching the component tree.",
          "Saved order is merged with the registry so a future section is never silently dropped.",
        ],
        refs: [issue(16), pr(17)],
      },
    ],
  },
  {
    id: "act-control-room",
    act: "Act IV",
    title: "The control room",
    lede: "The catalog is only half the product. The other half is the tooling that keeps it accurate, reviewable and safe to change.",
    beats: [
      {
        id: "scene-assistant",
        scene: "Scene 8 · Admin studio · 2:20 AM",
        title: "An assistant that reads before it speaks",
        body: [
          "Admin work means holding a lot of context at once: which movie is where, which provider is configured, what the last run did. The AdminAssistant started as a mission-control chat screen with a strict rule: look first, answer second.",
          "Phase one shipped a Groq chat API with read-only tools, a dark chat workspace, visible tool traces, a context inspector and a provider pill. It can read the project, search code, inspect movies and report health. It cannot edit production data.",
        ],
        details: [
          "Read-only tools include project_map, read_file, search_code, db_overview, list_movies, get_movie, get_settings, get_health, get_activity and get_catalog_stats.",
          "Every response exposes its tool trace and the context sent to the model.",
          "The page sits behind the admin session gate and was verified with unit, lint, build and browser checks.",
        ],
        refs: [issue(4), issue(5), issue(3)],
      },
      {
        id: "scene-workflow",
        scene: "Scene 9 · Pull request · 11:52 AM",
        title: "A workflow that remembers why",
        body: [
          "A changelog is only trustworthy if every change has a reason attached. The repository moved to an issue-first workflow: no issue, no work, no exceptions.",
          "The rule is enforced by a pull request gate that checks the linked open issue, its type, a milestone, orthogonal facets and the label limit. Alongside it came contributor templates, repository skills and an AI usage guide so tokens are spent on decisions instead of rediscovery.",
        ],
        details: [
          "GitHub Issue Forms, PR template and repository skills for issue tracking, commit storytelling and branch naming.",
          "Issue & label gate validates linked issues, issue types, milestones and orthogonal labels on every ready PR.",
          "AI usage stack documented in docs/AI_USAGE_OPTIMIZATION.md: CodeGraph, RTK, caveman, ponytail and billion-context.",
        ],
        refs: [issue(9), issue(11), issue(30), pr(31)],
      },
      {
        id: "scene-docs",
        scene: "Scene 10 · This page · Today",
        title: "The story becomes part of the product",
        body: [
          "Release notes used to end at a merged pull request. This page and the documentation beside it are the first attempt to keep the story in the product itself, written for the people who watch on TOTT as much as the people who build it.",
          "The docs use the same dark surface, hairline borders and Geist type as this page. The navigation on desktop and mobile now includes a direct route here, so the history stays one tap away.",
        ],
        details: [
          "Docs hub at /docs with sidebar navigation, on-this-page outline and keyboard-friendly mobile drawer.",
          "What's New timeline built with GSAP ScrollTrigger; every reveal is skipped when prefers-reduced-motion is set.",
          "The header gained a What's New link and a mobile navigation menu covering the whole catalog.",
        ],
        refs: [issue(32)],
      },
    ],
  },
];

export const WHATS_NEW_TOC: TocItem[] = WHATS_NEW_ACTS.map((act) => ({
  id: act.id,
  label: `${act.act} · ${act.title}`,
}));

export const WHATS_NEW_NEXT: NextItem[] = [
  {
    number: 20,
    title: "Learn live recommendations server-side from feedback events",
    note: "Move the bandit memory from one browser to the service so suggestions improve for everyone.",
    href: issueUrl(20),
  },
  {
    number: 21,
    title: "Add two-stage retrieval and ranking for live suggestions",
    note: "Cast a wider candidate net, then rank with richer signals.",
    href: issueUrl(21),
  },
  {
    number: 22,
    title: "Add trust, language filters and sharing to live news",
    note: "Help viewers narrow the catalog and pass a channel to someone else.",
    href: issueUrl(22),
  },
  {
    number: 23,
    title: "Harden the live news rail, seeding, thumbnails and tagging",
    note: "Tighten the data pipeline behind the shelf.",
    href: issueUrl(23),
  },
  {
    number: 7,
    title: "Unified multi-provider AI bridge",
    note: "One bridge in front of DeepSeek, Copilot, ChatGPT, Gemini and Grok.",
    href: issueUrl(7),
  },
  {
    number: 6,
    title: "Private GitHub App for automated PR reviews and issue triage",
    note: "Bring the review loop closer to the repository.",
    href: issueUrl(6),
  },
  {
    number: 8,
    title: "List TOTT's latest releases in BlackStudy /feed promo",
    note: "Give new releases a second home across the network.",
    href: issueUrl(8),
  },
];
