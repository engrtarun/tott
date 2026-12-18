import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Cloudflare Pages advanced mode: a single _worker.js handles dynamic routes
// and calls env.ASSETS.fetch() for static files. The OpenNext Worker already
// does exactly that, so we place its bundled output next to the static assets.
const root = process.cwd();
const out = join(root, ".pages-output");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const assets = join(root, ".open-next", "assets");
cpSync(assets, out, {
  recursive: true,
  // The legacy hero MP4s exceed Cloudflare's 25 MB per-file asset limit. The
  // carousel now embeds YouTube, so they are never part of the Pages output.
  filter: (src) => !src.endsWith(".mp4") && !src.endsWith(".assetsignore"),
});

const worker = join(root, ".wrangler", "dry-run", "worker.js");
if (!existsSync(worker)) {
  throw new Error("Missing bundled worker — run wrangler deploy --dry-run first");
}
copyFileSync(worker, join(out, "_worker.js"));
// Let Pages serve static files itself; the Worker only handles app routes.
// Without these exclusions every poster/HTML request reaches the Worker,
// which answers with its own 404 page.
writeFileSync(
  join(out, "_routes.json"),
  JSON.stringify({
    version: 1,
    include: ["/*"],
    exclude: [
      "/_next/*",
      "/about/*", "/contact/*", "/dmca/*", "/privacy-policy/*",
      "/category/*", "/posters/*", "/images/*", "/js/*", "/css/*",
      "/trailers/*", "/icons/*", "/artwork/*", "/admin-assistant/*",
      "/christmas-special/*", "/christmas-special",
      // 206 legacy static pages (public/<slug>-movie-<id>/index.html).
      // None of the app routes or catalog ids contain "-movie-"/"-series-"
      // as a mid-segment, so these two wildcards cannot shadow /movie/[id].
      "/*-movie-*", "/*-series-*",
      "/sw.js", "/manifest.webmanifest",
      // Document Picture-in-Picture helper page. Pages redirects *.html to the
      // clean URL, so the extensionless path must reach static assets too (and
      // stay out of the Worker, which would answer with the Next 404 page).
      "/player-pip", "/player-pip.html",
      // Root files listed explicitly. Cloudflare matches an extension
      // wildcard (/*.jpg) at ANY depth, so the old rule also excluded
      // /api/artwork/*.jpg and the poster API answered with a static 404.
      "/alpha.jpg", "/apple-touch-icon.png", "/chupChupKe.jpg",
      "/ek-tha-tiger-french-movie-poster.webp", "/favicon-96x96.png",
      "/heraFeri.jpg", "/icon.png", "/pathaan2.jpg", "/tigerJindaH.webp",
      "/tigervspathaan.jpg", "/TOTTlogo.png",
      "/*.svg", "/*.ico", "/*.webmanifest", "/*.txt", "/*.html",
    ],
  }),
);

console.log("Pages output ready at .pages-output");
