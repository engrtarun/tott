import { NextResponse } from "next/server";
import { artworkBranch, githubConfig } from "@/lib/github-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GITHUB_API = "https://api.github.com";
const REPO_DIR = "public/artwork";

const CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
};

/**
 * Serves committed artwork straight from the repository.
 *
 * The trailer automation commits new backdrops while the Worker is running, but
 * a commit does not rebuild the deployed asset bundle. Reading the file back
 * through the Contents API means a slide can point at fresh artwork the moment
 * it is generated instead of showing a broken image until the next deploy.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const segments = path ?? [];

  if (
    segments.length === 0 ||
    segments.some((segment) => !/^[A-Za-z0-9._-]+$/.test(segment) || segment === "..")
  ) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const ext = (segments[segments.length - 1].split(".").pop() ?? "").toLowerCase();
  const contentType = CONTENT_TYPES[ext];
  if (!contentType) {
    return NextResponse.json({ error: "Unsupported image type" }, { status: 415 });
  }

  const config = githubConfig();
  if (!config) {
    // No repo storage: the file may still ship with the deployed assets.
    return NextResponse.redirect(
      new URL(`/artwork/${segments.join("/")}`, new URL(request.url).origin),
      307,
    );
  }

  const repoPath = [REPO_DIR, ...segments].join("/");
  const url = new URL(`/repos/${config.repo}/contents/${repoPath}`, GITHUB_API);
  // Artwork lives on its own branch when configured; the release branch is
  // only the fallback for files committed before that split.
  const ref = artworkBranch();
  if (ref) url.searchParams.set("ref", ref);

  const response = await fetch(url.toString(), {
    headers: {
      "User-Agent": "tott-artwork",
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${config.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
    signal: AbortSignal.timeout(20_000),
  });

  if (response.status === 404) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!response.ok) {
    return NextResponse.json({ error: "Artwork read failed" }, { status: 502 });
  }

  const body = (await response.json()) as {
    content?: string;
    encoding?: string;
    sha?: string;
  };

  // GitHub's Contents API omits `content` for files above 1 MB (large
  // generated posters are 1-7 MB). Read those through the raw CDN instead of
  // returning an empty image, streaming the bytes so base64 decoding is never
  // charged to the Worker CPU budget.
  if (!body.content || body.encoding !== "base64") {
    if (!ref && body.sha) {
      const blobResponse = await fetch(
        `https://api.github.com/repos/${config.repo}/git/blobs/${body.sha}`,
        {
          headers: {
            "User-Agent": "tott-artwork",
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${config.token}`,
            "X-GitHub-Api-Version": "2022-11-28",
          },
          signal: AbortSignal.timeout(30_000),
        },
      );
      const blob = blobResponse.ok
        ? ((await blobResponse.json()) as { content?: string; encoding?: string })
        : null;
      if (!blob?.content || blob.encoding !== "base64") {
        return NextResponse.json({ error: "Artwork read failed" }, { status: 502 });
      }
      const bytes = Buffer.from(blob.content.replace(/\n/g, ""), "base64");
      return new NextResponse(new Uint8Array(bytes), {
        headers: {
          "Content-Type": contentType,
          "Content-Length": String(bytes.length),
          "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
        },
      });
    }
    if (!ref) {
      return NextResponse.json({ error: "Artwork read failed" }, { status: 502 });
    }
    const rawBase = `https://raw.githubusercontent.com/${config.repo}/${ref
      .split("/")
      .map(encodeURIComponent)
      .join("/")}`;
    const rawResponse = await fetch(
      `${rawBase}/${repoPath.split("/").map(encodeURIComponent).join("/")}`,
      {
        headers: {
          "User-Agent": "tott-artwork",
          Authorization: `Bearer ${config.token}`,
        },
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (!rawResponse.ok || !rawResponse.body) {
      return NextResponse.json({ error: "Artwork read failed" }, { status: 502 });
    }
    const headers: Record<string, string> = {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    };
    const length = rawResponse.headers.get("content-length");
    if (length) headers["Content-Length"] = length;
    return new NextResponse(rawResponse.body, { headers });
  }

  const bytes = Buffer.from(body.content.replace(/\n/g, ""), "base64");
  if (bytes.length === 0) {
    return NextResponse.json({ error: "Artwork is empty" }, { status: 404 });
  }

  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(bytes.length),
      // Artwork for a title is stable: a regenerated file keeps the same path.
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
