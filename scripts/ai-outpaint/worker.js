/**
 * Local FLUX.2 [klein] image-edit service.
 *
 *   npm run ai:serve                     # wrangler dev on 127.0.0.1:8787
 *   POST /generate  { prompt, image, width?, height? }  -> image bytes
 *   GET  /health                                        -> { ok, model }
 *
 * Runs the same Workers AI binding the deployed Worker uses, but from this
 * machine, so the bulk poster script can outpaint without the Qwen bridge and
 * without any captcha. `image` is a public https URL or a base64 data URL.
 *
 * Input shape verified against @cf/black-forest-labs/flux-2-klein-9b:
 *   env.AI.run(model, { multipart: { body, contentType } })   -> { image: base64 }
 * A plain JSON body fails with "required properties at '/' are 'multipart'",
 * and handing FormData straight to the binding fails with "Content-Type is
 * required with ReadableStream inputs".
 */
const MODEL = "@cf/black-forest-labs/flux-2-klein-9b";
const MAX_BYTES = 10 * 1024 * 1024;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...CORS },
  });
}

async function loadImage(source) {
  if (source.startsWith("data:")) {
    const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/is.exec(source);
    if (!match) throw new Error("Unsupported data URL");
    const binary = atob(match[2].replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return { bytes, contentType: match[1].toLowerCase() };
  }

  const parsed = new URL(source);
  if (parsed.protocol !== "https:") throw new Error("image must be an https URL");
  const response = await fetch(source);
  if (!response.ok) throw new Error(`image fetch failed: HTTP ${response.status}`);
  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    contentType: response.headers.get("content-type") || "image/jpeg",
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === "/health") {
      return json({ ok: true, model: MODEL, binding: Boolean(env.AI) });
    }

    if (url.pathname !== "/generate") return json({ error: "not found" }, 404);

    let body;
    try {
      body = request.method === "POST"
        ? await request.json()
        : {
            prompt: url.searchParams.get("prompt"),
            image: url.searchParams.get("image"),
            width: url.searchParams.get("width"),
            height: url.searchParams.get("height"),
          };
    } catch {
      return json({ error: "invalid JSON body" }, 400);
    }

    const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
    const image = typeof body?.image === "string" ? body.image.trim() : "";
    if (prompt.length < 3) return json({ error: "prompt is required" }, 400);
    if (!image) return json({ error: "image is required" }, 400);

    const width = Number(body?.width) || 1024;
    const height = Number(body?.height) || 1536;

    let reference;
    try {
      reference = await loadImage(image);
    } catch (error) {
      return json({ error: String(error?.message || error) }, 400);
    }
    if (reference.bytes.byteLength > MAX_BYTES) return json({ error: "image is too large" }, 413);

    const extension = reference.contentType.includes("png") ? "png" : "jpg";
    const form = new FormData();
    form.append("prompt", prompt);
    form.append(
      "input_image_0",
      new File([reference.bytes], `reference.${extension}`, { type: reference.contentType }),
    );
    form.append("width", String(width));
    form.append("height", String(height));

    const started = Date.now();
    const wrapped = new Response(form);
    let result;
    try {
      result = await env.AI.run(MODEL, {
        multipart: {
          body: wrapped.body,
          contentType: wrapped.headers.get("content-type"),
        },
      });
    } catch (error) {
      return json({ error: String(error?.message || error) }, 502);
    }

    const base64 = typeof result === "string" ? result : result?.image;
    if (!base64) return json({ error: "model returned no image" }, 502);

    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);

    return new Response(bytes, {
      headers: {
        "content-type": "image/jpeg",
        "x-model": MODEL,
        "x-ms": String(Date.now() - started),
        "x-size": `${width}x${height}`,
        ...CORS,
      },
    });
  },
};
