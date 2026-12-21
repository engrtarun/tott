import { githubConfig, writeGitHubBinary } from "./github-store";
import type { GeneratedImage } from "./image-gen";

/**
 * Generated artwork has to outlive the generator. CDN links from an image API
 * are temporary, so the bytes are stored on the server and served back through
 * the app:
 *
 *  - deployed: GitHub Contents API -> `/api/artwork/<kind>/<file>`, which reads
 *    the committed file back and works without waiting for a redeploy;
 *  - local development: written straight into `public/artwork/<kind>/`, so the
 *    admin flow works with no token at all.
 *
 * A missing token in production throws instead of handing the caller a path
 * that will never exist.
 */
function decodeDataUrl(dataUrl: string): { bytes: Buffer; ext: string } | null {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) return null;
  const subtype = match[1].toLowerCase().split("/")[1];
  const ext = subtype === "jpeg" ? "jpg" : subtype === "svg+xml" ? "svg" : subtype;
  return { bytes: Buffer.from(match[2].replace(/\s+/g, ""), "base64"), ext };
}

/**
 * Persists a generated backdrop and returns the URL to store on the hero item.
 * Throws when the image is unusable or storage is not configured, so the
 * caller can leave the slide on its existing thumbnail instead of writing a
 * link that will expire.
 */
export async function storeHeroArtwork(id: string, image: GeneratedImage): Promise<string> {
  return storeImage("hero", id, image);
}

/** Persists a 2:3 card poster generated from a YouTube thumbnail. */
export async function storeMoviePoster(id: string, image: GeneratedImage): Promise<string> {
  return storeImage("posters", id, image);
}

/** Local-only fallback: the repo checkout itself is the storage. */
async function storeLocally(
  kind: "hero" | "posters",
  file: string,
  bytes: Uint8Array,
): Promise<string | null> {
  if (process.env.NODE_ENV === "production") return null;
  try {
    const [fs, path] = await Promise.all([
      import("node:fs/promises"),
      import("node:path"),
    ]);
    const dir = path.join(process.cwd(), "public", "artwork", kind);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, file), bytes);
    return `/artwork/${kind}/${file}`;
  } catch {
    // The Cloudflare runtime exposes fs shims that throw; treat as unavailable.
    return null;
  }
}

async function storeImage(
  kind: "hero" | "posters",
  id: string,
  image: GeneratedImage,
): Promise<string> {
  const decoded = decodeDataUrl(image.dataUrl);
  if (!decoded || decoded.bytes.length === 0) {
    throw new Error("Generated image is not a usable base64 data URL");
  }

  const file = `${id.replace(/[^A-Za-z0-9._-]/g, "-")}.${decoded.ext}`;

  if (githubConfig()) {
    await writeGitHubBinary(
      `public/artwork/${kind}/${file}`,
      decoded.bytes,
      `artwork: ${kind} image for ${id}`,
    );
    return `/api/artwork/${kind}/${file}`;
  }

  const local = await storeLocally(kind, file, decoded.bytes);
  if (local) return local;

  throw new Error(
    "Artwork storage is not configured here — set GITHUB_TOKEN and GITHUB_REPO to commit generated images.",
  );
}
