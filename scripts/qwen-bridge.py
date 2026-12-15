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
    QWEN_TOKEN_FILE      file holding the token (default .qwen/token.txt)
    QWEN_IMAGE_PROVIDER  auto | qwen | pollinations   (default auto)

Session capture
    Qwen authorises uploads and image edits through its web session cookies, so
    the bearer token alone is not enough. Open a logged-in chat.qwen.ai tab and
    run the snippet printed by `npm run qwen:login`; it posts the session to
    POST /__session, which is loopback-only and writes .qwen/session.json.
"""

from __future__ import annotations

import asyncio
import base64
import json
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
PROVIDER = os.environ.get("QWEN_IMAGE_PROVIDER", "auto").strip().lower() or "auto"


def _read_token_file() -> str:
    """Token from QWEN_TOKEN_FILE, or .qwen/token.txt next to the repo.

    Keeping the token in a gitignored file means it never has to be typed into a
    shell command (and so never lands in shell history or a chat transcript).
    """
    repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    explicit = os.environ.get("QWEN_TOKEN_FILE", "").strip()
    candidates = [explicit] if explicit else []
    candidates.append(os.path.join(repo_root, ".qwen", "token.txt"))
    for candidate in candidates:
        try:
            with open(candidate, "r", encoding="utf-8-sig") as handle:
                value = handle.read().strip().strip('"').strip("'")
        except OSError:
            continue
        if value:
            return value
    return ""


_ENV_TOKEN = os.environ.get("QWEN_TOKEN", "").strip()


def current_token() -> str:
    """Bearer token for chat.qwen.ai.

    The env var wins; otherwise the token file is re-read on every use, so
    dropping a fresh token into .qwen/token.txt takes effect without restarting
    the bridge.
    """
    return _ENV_TOKEN or _read_token_file()


REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SESSION_FILE = os.path.join(REPO_ROOT, ".qwen", "session.json")
WEB_VERSION = os.environ.get("QWEN_WEB_VERSION", "0.3.65").strip() or "0.3.65"

_session_cache: dict = {"mtime": None, "data": {}}


def _read_session() -> dict:
    """Browser session captured from a logged-in chat.qwen.ai tab.

    Qwen authorises file uploads and image edits through its web session
    cookies, not the bearer token alone, so the bridge needs both. The file is
    written by the /__session endpoint and re-read whenever it changes.
    """
    try:
        mtime = os.path.getmtime(SESSION_FILE)
    except OSError:
        _session_cache.update({"mtime": None, "data": {}})
        return {}
    if _session_cache["mtime"] != mtime:
        try:
            with open(SESSION_FILE, "r", encoding="utf-8-sig") as handle:
                payload = json.load(handle)
        except (OSError, json.JSONDecodeError):
            payload = {}
        _session_cache.update({"mtime": mtime, "data": payload if isinstance(payload, dict) else {}})
    return _session_cache["data"]


def _install_session_headers() -> None:
    """Make qwen-reverse send the captured browser cookies and user agent.

    The package builds its own cookies for anonymous use; a logged-in session
    has to keep the browser's, otherwise Qwen answers 401 on file uploads.
    """
    try:
        import qwen_reverse.client as client
    except ImportError:
        return
    original = client._get_headers
    if getattr(original, "__tott_session__", False):
        return

    def patched(token: Optional[str] = None):
        headers = original(token)
        session = _read_session()
        if session.get("cookie"):
            headers["Cookie"] = session["cookie"]
        if session.get("user_agent"):
            headers["User-Agent"] = session["user_agent"]
        headers["version"] = WEB_VERSION
        return headers

    patched.__tott_session__ = True  # type: ignore[attr-defined]
    client._get_headers = patched

QWEN_MODEL = os.environ.get("QWEN_IMAGE_MODEL", "qwen3.8-max")
# `flux` and the default model sit behind the paid tier and answer 402 for
# anonymous callers; `turbo` still renders on the free tier.
POLLINATIONS_MODEL = os.environ.get("POLLINATIONS_MODEL", "turbo")

# qwen-reverse documents five ratios, but the upstream API also accepts 2:3 and
# 3:2, and a movie poster needs a true 2:3.
RATIOS = ("1:1", "2:3", "3:2", "4:3", "3:4", "16:9", "9:16")
POLLINATIONS_SIZE = {
    "1:1": (512, 512),
    "4:3": (640, 480),
    "3:4": (480, 640),
    # The anonymous tier rejects anything above ~576x576, so a 2:3 poster is
    # capped here; qwen renders the full 1024x1536.
    "2:3": (576, 864),
    "3:2": (864, 576),
    "16:9": (896, 504),
    "9:16": (504, 896),
}

app = FastAPI(title="TOTT image bridge", version="2.1.0")

# Qwen's web session cookies travel with every request from the moment the
# package is imported, so a freshly captured session needs no restart.
_install_session_headers()


@app.middleware("http")
async def allow_browser_session_capture(request: Request, call_next):
    """Let the chat.qwen.ai tab post its own session to this loopback bridge.

    A page on https:// cannot call http://127.0.0.1 without the private-network
    preflight, and the browser always sends OPTIONS first. Only the session
    endpoint needs this, but answering it here keeps the app code simple.
    """
    if request.method == "OPTIONS":
        response = JSONResponse({}, status_code=204)
    else:
        response = await call_next(request)
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Headers"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    response.headers["Access-Control-Allow-Private-Network"] = "true"
    return response

PUBLIC_PATHS = {"/", "/health", "/v1/models", "/docs", "/openapi.json", "/redoc"}


def active_provider() -> str:
    if PROVIDER in ("qwen", "pollinations"):
        return PROVIDER
    return "qwen" if current_token() else "pollinations"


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
    # Reference image for outpaint/img2img: an https URL or a data URL.
    image: Optional[str] = None
    strength: float = 0.45


OUTPAINT_PROMPT = (
    "Extend this exact movie thumbnail into a vertical 2:3 movie poster. "
    "Outpaint the top and bottom background naturally (sky, ground, bokeh, "
    "cinematic set) so it fills the frame. Keep the original actors, faces, "
    "poses, clothes, title, logo and every piece of text exactly as they are. "
    "Seamless continuation, cinematic lighting, full-bleed. "
    "No borders, no letterbox, no blur bars, no black bars, no text distortion."
)


async def generate_qwen(prompt: str, ratio: str, image: Optional[str]) -> list[dict]:
    from qwen_reverse import Image, ImageEdit

    # qwen-reverse documents 1:1 / 4:3 / 3:4 / 16:9 / 9:16 only. `size` is
    # forwarded verbatim, so 2:3 normally works, but if the upstream rejects it
    # we retry with 3:4 rather than failing the poster outright.
    ratios = [ratio] + (["3:4"] if ratio == "2:3" else [])
    urls: list[str] = []
    last_error: Optional[Exception] = None
    for candidate in ratios:
        try:
            if image:
                # Reference-driven path: the thumbnail is the source of truth for
                # people, costumes and typography; the model only extends canvas.
                editor = ImageEdit(token=current_token(), model=QWEN_MODEL)
                urls = await editor.edit_image(
                    f"{prompt}\n\n{OUTPAINT_PROMPT}", image, aspect_ratio=candidate
                )
            else:
                generator = Image(token=current_token(), model=QWEN_MODEL)
                urls = await generator.generate(prompt, aspect_ratio=candidate)
        except Exception as error:  # noqa: BLE001 - surfaced to the caller below
            last_error = error
            urls = []
        if urls:
            if candidate != ratio:
                print(f"[bridge] {ratio} rejected upstream, used {candidate}")
            break

    if not urls:
        if last_error is not None:
            raise last_error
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


class SessionPayload(BaseModel):
    token: Optional[str] = None
    cookie: str = ""
    user_agent: str = ""


@app.post("/__session")
async def save_session(body: SessionPayload) -> JSONResponse:
    """Accept the logged-in browser's session from the chat.qwen.ai tab.

    Loopback only: the page runs on this machine, and the cookies grant full
    access to the account, so this must never be reachable from the network.
    """
    if HOST not in ("127.0.0.1", "localhost", "::1"):
        return JSONResponse(
            {"error": "session capture is only available on a loopback bridge"},
            status_code=403,
            headers={"Access-Control-Allow-Origin": "*"},
        )

    cookie = body.cookie.strip()
    if not cookie:
        return JSONResponse(
            {"error": "cookie is empty — run the snippet on a logged-in chat.qwen.ai tab"},
            status_code=400,
            headers={"Access-Control-Allow-Origin": "*"},
        )

    os.makedirs(os.path.dirname(SESSION_FILE), exist_ok=True)
    payload = {
        "cookie": cookie,
        "user_agent": body.user_agent.strip(),
        "saved_at": int(time.time()),
    }
    with open(SESSION_FILE, "w", encoding="utf-8") as handle:
        json.dump(payload, handle)
    try:
        os.chmod(SESSION_FILE, 0o600)
    except OSError:
        pass

    token = (body.token or "").strip()
    if token:
        with open(os.path.join(REPO_ROOT, ".qwen", "token.txt"), "w", encoding="utf-8") as handle:
            handle.write(token)

    _session_cache["mtime"] = None
    return JSONResponse(
        {
            "ok": True,
            "cookies": cookie.count("="),
            "token": bool(token or current_token()),
        },
        headers={"Access-Control-Allow-Origin": "*"},
    )


@app.get("/health")
async def health() -> dict:
    session = _read_session()
    return {
        "status": "ok",
        "provider": active_provider(),
        "qwen_authenticated": bool(current_token()),
        "qwen_session": bool(session.get("cookie")),
        "model": QWEN_MODEL if active_provider() == "qwen" else POLLINATIONS_MODEL,
        # Only qwen-reverse can take a reference image, and only with a token.
        "supports_image": active_provider() == "qwen" and bool(current_token()),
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

    if provider == "qwen" and not current_token():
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

    if body.image and provider != "qwen":
        # There is no keyless image-to-image API: Pollinations' kontext model
        # sits behind its own key. Refuse instead of silently ignoring the
        # reference and inventing a different poster.
        return JSONResponse(
            {
                "error": {
                    "message": (
                        "Image input needs a reference-capable provider. Set "
                        "QWEN_TOKEN and restart the bridge."
                    ),
                    "type": "invalid_request_error",
                }
            },
            status_code=400,
        )

    try:
        if provider == "qwen":
            data = await generate_qwen(prompt, ratio, body.image)
        else:
            data = await generate_pollinations(prompt, ratio)
    except Exception as error:  # surfaced to the caller as a 502
        # Last resort only: a dead token should not stop widescreen backdrops.
        # With a reference image there is no keyless fallback, so we fail loudly
        # instead of quietly inventing a different poster.
        if provider == "qwen" and not body.image and PROVIDER == "auto":
            print(f"[bridge] qwen failed ({error}); falling back to pollinations")
            try:
                data = await generate_pollinations(prompt, ratio)
                provider = "pollinations"
            except Exception as fallback_error:  # noqa: BLE001
                return JSONResponse(
                    {
                        "error": {
                            "message": (
                                f"qwen: {error}; pollinations: {fallback_error}"
                            ),
                            "type": "server_error",
                        }
                    },
                    status_code=502,
                )
        else:
            return JSONResponse(
                {
                    "error": {
                        "message": f"{type(error).__name__}: {error}",
                        "type": "server_error",
                    }
                },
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
        f" (qwen token: {'yes' if current_token() else 'no'},"
        f" bridge token: {'yes' if BRIDGE_TOKEN else 'no'})"
    )
    uvicorn.run(app, host=HOST, port=PORT, log_level="info")


if __name__ == "__main__":
    main()
