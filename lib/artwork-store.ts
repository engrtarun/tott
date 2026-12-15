import { writeGitHubBinary } from "./github-store";
import type { GeneratedImage } from "./image-gen";

/**
 * Generated artwork has to outlive the generator. CDN links from an image API
 * are temporary, so the bytes are committed to the repository and served back
 * through /api/artwork, which works without waiting for a redeploy.
 */
const REPO_DIR = "public/artwork/hero";

function decodeDataUrl(dataUrl: string): { bytes: Buffer; ext: string } | null {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) return null;
  const subtype = match[1].toLowerCase().split("/")[1];
  const ext = subtype === "jpeg" ? "jpg" : subtype === "svg+xml" ? "svg" : subtype;
  return { bytes: Buffer.from(match[2].replace(/\s+/g, ""), "base64"), ext };
}

/**
 * Persists a generated backdrop and returns the URL to store on the hero item.
 * Throws when the image is unusable or GitHub storage is not configured, so the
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
  await writeGitHubBinary(
    `${REPO_DIR}/${file}`,
    decoded.bytes,
    `artwork: ${kind} image for ${id}`,
  );
  return `/api/artwork/${kind}/${file}`;
}
