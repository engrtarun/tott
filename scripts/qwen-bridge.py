#!/usr/bin/env python3
"""Local image bridge for TOTT.

Speaks the OpenAI images API so the Next.js app and the trailer automation can
ask for artwork without knowing which generator is behind it.

    npm run qwen:bridge

Providers
    qwen          qwen-reverse (chat.qwen.ai). Needs QWEN_TOKEN: anonymous guest
                  access is gated by Aliyun risk control and answers with a
                  captcha, and the package's device-login endpoint now returns
                  405, so a browser token is the only working path.
    pollinations  Keyless fallback so artwork still flows when no Qwen token is
                  configured.

Environment
    QWEN_BRIDGE_HOST     default 127.0.0.1
    QWEN_BRIDGE_PORT     default 8090
    QWEN_BRIDGE_TOKEN    optional bearer token; required for non-loopback hosts
    QWEN_TOKEN           chat.qwen.ai bearer token (enables the qwen provider)
    QWEN_IMAGE_PROVIDER  auto | qwen | pollinations   (default auto)
"""

from __future__ import annotations

import asyncio
import base64
import os
import sys
import time
from typing import Literal, Optional
from urllib.parse import quote

import aiohttp
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

HOST = os.environ.get("QWEN_BRIDGE_HOST", "127.0.0.1").strip() or "127.0.0.1"
PORT = int(os.environ.get("QWEN_BRIDGE_PORT", "8090"))
BRIDGE_TOKEN = os.environ.get("QWEN_BRIDGE_TOKEN", "").strip()
QWEN_TOKEN = os.environ.get("QWEN_TOKEN", "").strip()
PROVIDER = os.environ.get("QWEN_IMAGE_PROVIDER", "auto").strip().lower() or "auto"

QWEN_MODEL = os.environ.get("QWEN_IMAGE_MODEL", "qwen3.8-max")
# `flux` and the default model sit behind the paid tier and answer 402 for
# anonymous callers; `turbo` still renders on the free tier.
POLLINATIONS_MODEL = os.environ.get("POLLINATIONS_MODEL", "turbo")

# qwen-reverse understands exactly these five values.
RATIOS = ("1:1", "4:3", "3:4", "16:9", "9:16")
POLLINATIONS_SIZE = {
    "1:1": (512, 512),
    "4:3": (640, 480),
    "3:4": (480, 640),
    "16:9": (896, 504),
    "9:16": (432, 768),
}

app = FastAPI(title="TOTT image bridge", version="2.0.0")

PUBLIC_PATHS = {"/", "/health", "/v1/models", "/docs", "/openapi.json", "/redoc"}


def active_provider() -> str:
    if PROVIDER in ("qwen", "pollinations"):
        return PROVIDER
    return "qwen" if QWEN_TOKEN else "pollinations"


def ratio_from_size(size: Optional[str]) -> str:
    """Map an OpenAI `size` string onto a ratio qwen-reverse accepts."""
    if not size:
        return "1:1"
    value = size.lower().replace(" ", "")
    if value in RATIOS:
        return value
    try:
        width, height = (int(part) for part in value.split("x", 1))
    except (ValueError, TypeError):
        return "1:1"
    if height > width * 1.15:
        return "3:4"
    if width > height * 1.15:
        return "16:9"
    return "1:1"


class ImageRequest(BaseModel):
    prompt: str
    model: Optional[str] = None
    n: int = 1
    size: str = "1024x1024"
    response_format: Literal["url", "b64_json"] = "url"
    user: Optional[str] = None
    token: Optional[str] = None
    aspect_ratio: Optional[str] = None


async def generate_qwen(prompt: str, ratio: str) -> list[dict]:
    from qwen_reverse import Image

    image = Image(token=QWEN_TOKEN, model=QWEN_MODEL)
    urls = await image.generate(prompt, aspect_ratio=ratio)
    if not urls:
        raise RuntimeError(
            "Qwen returned no image. The token may have expired, or risk control "
            "answered with a captcha."
        )
    return [{"url": url} for url in urls]


async def generate_pollinations(prompt: str, ratio: str) -> list[dict]:
    width, height = POLLINATIONS_SIZE.get(ratio, (512, 512))
    url = (
        "https://image.pollinations.ai/prompt/"
        + quote(prompt[:900], safe="")
        + f"?width={width}&height={height}&nologo=true"
        + f"&model={POLLINATIONS_MODEL}&seed={int(time.time()) % 100000}"
    )
    timeout = aiohttp.ClientTimeout(total=180)
    # The anonymous tier answers 402 when a burst trips its quota, so back off
    # instead of failing the slide outright.
    last = "Pollinations did not answer"
    async with aiohttp.ClientSession(timeout=timeout) as session:
        for delay in (0, 15, 30, 45, 60):
            if delay:
                await asyncio.sleep(delay)
            try:
                async with session.get(url) as response:
                    if response.status != 200:
                        last = f"Pollinations returned HTTP {response.status}"
                        if response.status in (402, 429, 500, 502, 503, 504):
                            continue
                        raise RuntimeError(last)
                    body = await response.read()
                if not body:
                    last = "Pollinations returned an empty image"
                    continue
                # Hand back base64 so the caller can persist it immediately:
                # generated links are temporary and must never be stored.
                return [{"b64_json": base64.b64encode(body).decode("ascii")}]
            except aiohttp.ClientError as error:
                last = f"{type(error).__name__}: {error}"
                continue
    raise RuntimeError(last)


@app.get("/health")
async def health() -> dict:
    return {
        "status": "ok",
        "provider": active_provider(),
        "qwen_authenticated": bool(QWEN_TOKEN),
        "model": QWEN_MODEL if active_provider() == "qwen" else POLLINATIONS_MODEL,
    }


@app.get("/v1/models")
async def models() -> dict:
    provider = active_provider()
    return {
        "object": "list",
        "data": [
            {
                "id": QWEN_MODEL if provider == "qwen" else POLLINATIONS_MODEL,
                "object": "model",
                "owned_by": provider,
            }
        ],
    }


@app.post("/v1/images/generations")
async def generate(request: Request, body: ImageRequest) -> JSONResponse:
    prompt = body.prompt.strip()
    if len(prompt) < 3:
        return JSONResponse(
            {"error": {"message": "Prompt is too short", "type": "invalid_request_error"}},
            status_code=400,
        )

    ratio = body.aspect_ratio if body.aspect_ratio in RATIOS else ratio_from_size(body.size)
    provider = active_provider()

    if provider == "qwen" and not QWEN_TOKEN:
        return JSONResponse(
            {
                "error": {
                    "message": (
                        "The qwen provider needs QWEN_TOKEN. Anonymous guest access "
                        "is blocked by Qwen risk control."
                    ),
                    "type": "authentication_error",
                }
            },
            status_code=401,
        )

    try:
        if provider == "qwen":
            data = await generate_qwen(prompt, ratio)
        else:
            data = await generate_pollinations(prompt, ratio)
    except Exception as error:  # surfaced to the caller as a 502
        return JSONResponse(
            {"error": {"message": f"{type(error).__name__}: {error}", "type": "server_error"}},
            status_code=502,
        )

    if provider == "pollinations":
        data = data[: body.n]
    return JSONResponse({"created": int(time.time()), "data": data})


if BRIDGE_TOKEN:
    @app.middleware("http")
    async def require_bearer(request: Request, call_next):
        if request.url.path in PUBLIC_PATHS:
            return await call_next(request)
        if request.headers.get("authorization", "") != f"Bearer {BRIDGE_TOKEN}":
            return JSONResponse(
                {
                    "error": {
                        "message": "Missing or invalid bridge token",
                        "type": "authentication_error",
                    }
                },
                status_code=401,
            )
        return await call_next(request)


def main() -> None:
    if HOST not in ("127.0.0.1", "localhost", "::1") and not BRIDGE_TOKEN:
        raise SystemExit(
            "Refusing to bind the image bridge to a non-loopback interface "
            "without QWEN_BRIDGE_TOKEN. Set a token first."
        )

    try:
        import qwen_reverse  # noqa: F401
    except ImportError:
        print("qwen-reverse is not installed; run `npm run qwen:setup`.", file=sys.stderr)

    import uvicorn

    provider = active_provider()
    print(
        f"Image bridge on http://{HOST}:{PORT} — provider {provider}"
        f" (qwen token: {'yes' if QWEN_TOKEN else 'no'},"
        f" bridge token: {'yes' if BRIDGE_TOKEN else 'no'})"
    )
    uvicorn.run(app, host=HOST, port=PORT, log_level="info")


if __name__ == "__main__":
    main()
