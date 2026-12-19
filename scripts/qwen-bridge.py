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
import math
import os
import subprocess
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

_BRIDGE_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_SESSION_SCRIPT = os.path.join(_BRIDGE_ROOT, "scripts", "qwen-session.mjs")
_last_refresh_attempt = 0.0


def _token_expiry(token: str) -> Optional[float]:
    """Read the JWT `exp` claim. Scheduling only — never an authenticity check."""
    try:
        payload = token.split(".")[1]
        padded = payload + "=" * (-len(payload) % 4)
        claims = json.loads(base64.urlsafe_b64decode(padded))
        exp = float(claims["exp"])
        return exp if math.isfinite(exp) else None
    except (AttributeError, IndexError, KeyError, TypeError, ValueError):
        return None


def _refresh_via_node() -> None:
    """Ask the Node session manager for a fresh access token.

    The access token lives about 15 minutes and the renewing credential is the
    HttpOnly `refresh_token` cookie, which only a real browser context can read.
    scripts/qwen-session.mjs owns both the Playwright capture and the refresh
    header contract (Origin / x-request-origin / Version), so Python must not
    grow a second copy of it.
    """
    global _last_refresh_attempt
    now = time.time()
    # A dead session must not spawn a node process on every single request.
    if now - _last_refresh_attempt < 30:
        return
    _last_refresh_attempt = now
    if not os.path.exists(_SESSION_SCRIPT):
        print("[bridge] qwen-session.mjs not found; cannot refresh", flush=True)
        return
    try:
        # Capture the output: a refresh that dies silently leaves the bridge
        # answering 401 with no clue in the logs. `ensure` prints either
        # "token refreshed — expires …" or the upstream reason; neither is a
        # secret (tokens are never logged by the session manager).
        proc = subprocess.run(
            ["node", _SESSION_SCRIPT, "ensure"],
            cwd=_BRIDGE_ROOT,
            timeout=45,
            capture_output=True,
            text=True,
            check=False,
        )
    except (OSError, subprocess.SubprocessError) as error:
        print(f"[bridge] token refresh spawn failed: {error}", flush=True)
        return
    tail = ((proc.stdout or "") + (proc.stderr or "")).strip().splitlines()
    if proc.returncode != 0:
        detail = tail[-1][:200] if tail else "no output"
        print(f"[bridge] token refresh failed (rc={proc.returncode}): {detail}", flush=True)
    elif tail:
        print(f"[bridge] {tail[-1][:200]}", flush=True)


def _cookie_value(header: str, name: str) -> str:
    """Read one cookie out of a `a=b; c=d` header string."""
    for part in (header or "").split(";"):
        key, _, value = part.strip().partition("=")
        if key == name:
            return value
    return ""


def peek_token() -> tuple[str, Optional[float]]:
    """The stored token and its expiry, without refreshing.

    /health must answer in milliseconds: the admin badge polls it on every
    page load, and a refresh attempt can take seconds. Only a real generation
    request is allowed to spend time minting a token.
    """
    token = _ENV_TOKEN or _read_token_file()
    return token, (_token_expiry(token) if token else None)


def current_token() -> str:
    """A bearer token that is valid *now*.

    The env var wins; otherwise the token file is read and, when it is missing
    or within three minutes of expiry, the session manager refreshes it. Before
    this, the bridge reused whatever the old capture saved, which died roughly
    15 minutes later and answered "Token has expired" on every request.
    """
    if _ENV_TOKEN:
        return _ENV_TOKEN

    token = _read_token_file()
    expiry = _token_expiry(token) if token else None
    if not token or expiry is None or expiry - time.time() < 180:
        _refresh_via_node()
        token = _read_token_file() or token
    return token


REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SESSION_FILE = os.path.join(REPO_ROOT, ".qwen", "session.json")
# Chat reuse (user, 2026-12-17: "60 sawaal = 60 chats ... not good"): the
# AdminAssistant's turns all land in ONE qwen.ai conversation instead of
# create_chat() making a new chat per question. State lives next to the
# session file (gitignored); on Render the container filesystem resets on
# redeploy, which only costs one fresh chat — bookkeeping, never a failure.
CHAT_STATE_FILE = os.path.join(REPO_ROOT, ".qwen", "chat-state.json")
CHAT_ROTATE_REQUESTS = 15       # requests per reused conversation
CHAT_ROTATE_CHARS = 80_000      # cumulative merged-prompt characters
CHAT_ROTATE_AGE_S = 12 * 3600   # never keep a reused conversation longer


def _load_chat_state() -> dict:
    try:
        with open(CHAT_STATE_FILE, "r", encoding="utf-8") as handle:
            data = json.load(handle)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _save_chat_state(state: dict) -> None:
    try:
        os.makedirs(os.path.dirname(CHAT_STATE_FILE), exist_ok=True)
        tmp = CHAT_STATE_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as handle:
            json.dump(state, handle)
        os.replace(tmp, CHAT_STATE_FILE)
    except OSError as error:  # bookkeeping must never fail a chat
        print(f"[bridge] chat state save failed: {error}", flush=True)
# Live /api/config answers 0.4.4 (checked 2026-12-16); a stale version header is
# one of the reasons the WAF starts answering with a challenge.
WEB_VERSION = os.environ.get("QWEN_WEB_VERSION", "0.4.4").strip() or "0.4.4"
# The real chat.qwen.ai client sends only `bx-v`; bx-ua/bx-umidtoken ride as
# browser cookies. Set QWEN_SEND_BX_UA=1 to restore the old synthetic headers.
SEND_BX_UA = os.environ.get("QWEN_SEND_BX_UA", "").strip().lower() in ("1", "true", "yes")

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
    """Make qwen-reverse send the captured browser cookies and fingerprint.

    Three things differ from the package defaults, all verified against the live
    site and against working reverse-engineered clients:

    1. The access token comes from `.qwen/session.json` and is refreshed by
       scripts/qwen-session.mjs, because it expires in ~15 minutes.
    2. `version` tracks the site's own /api/config value; the package ships 0.2.84
       and this bridge used to pin 0.3.65 while the site was on 0.4.4.
    3. The package injects a synthetic `bx-ua` header and a fetched `bx-umidtoken`.
       The real web client sends neither as headers — the WAF already carries them
       as cookies from the captured browser session. Set QWEN_SEND_BX_UA=1 to put
       the legacy headers back when debugging.
    """
    try:
        import qwen_reverse.client as client
    except ImportError:
        return

    original_headers = client._get_headers
    original_attach = getattr(client, "_attach_extra_headers", None)

    if not getattr(original_headers, "__tott_session__", False):

        def patched(token: Optional[str] = None):
            headers = original_headers(token)
            session = _read_session()
            if session.get("cookie"):
                headers["Cookie"] = session["cookie"]
            if session.get("user_agent"):
                headers["User-Agent"] = session["user_agent"]
            headers["version"] = session.get("web_version") or WEB_VERSION
            if session.get("bx_version"):
                headers["bx-v"] = session["bx_version"]
            if session.get("sec_ch_ua"):
                headers["sec-ch-ua"] = session["sec_ch_ua"]
                headers["sec-ch-ua-mobile"] = session.get("sec_ch_ua_mobile") or "?0"
                if session.get("sec_ch_ua_platform"):
                    headers["sec-ch-ua-platform"] = session["sec_ch_ua_platform"]
            return headers

        patched.__tott_session__ = True  # type: ignore[attr-defined]
        client._get_headers = patched

    if original_attach is not None and not getattr(original_attach, "__tott_session__", False):

        async def patched_attach(headers: dict, proxy: Optional[str] = None):
            await original_attach(headers, proxy)
            session = _read_session()
            if not SEND_BX_UA:
                headers.pop("bx-ua", None)
                headers.pop("bx-umidtoken", None)
            headers["version"] = session.get("web_version") or WEB_VERSION
            if session.get("bx_version"):
                headers["bx-v"] = session["bx_version"]
            return headers

        patched_attach.__tott_session__ = True  # type: ignore[attr-defined]
        client._attach_extra_headers = patched_attach

    original_events = getattr(client, "_events_from_chunk", None)
    if original_events is not None and not getattr(original_events, "__tott_session__", False):

        def patched_events(chunk: dict):
            events, usage, response_id = original_events(chunk)
            # Live site (web 0.4.4) delivers the image URL in `content` of the
            # phase=image_gen, status=finished chunk. The package only reads
            # `status=typing`, so the URL was silently dropped and
            # edit_image() came back empty (verified 2026-12-16 from a raw
            # SSE chunk dump: one final chunk carrying the cdn.qwenlm.ai URL).
            choices = chunk.get("choices") or []
            if choices:
                delta = (choices[0] or {}).get("delta") or {}
                if (
                    delta.get("phase") == "image_gen"
                    and delta.get("status") == "finished"
                    and delta.get("content")
                ):
                    events = [
                        (
                            "image",
                            {"url": delta["content"], "extra": delta.get("extra") or {}},
                        ),
                        *events,
                    ]
            return events, usage, response_id

        patched_events.__tott_session__ = True  # type: ignore[attr-defined]
        client._events_from_chunk = patched_events

QWEN_MODEL = os.environ.get("QWEN_IMAGE_MODEL", "qwen3.8-max")
# `flux` and the default model sit behind the paid tier and answer 402 for
# anonymous callers; `turbo` still renders on the free tier.
POLLINATIONS_MODEL = os.environ.get("POLLINATIONS_MODEL", "turbo")

# qwen-reverse documents five ratios, but the upstream API also accepts 2:3 and
# 3:2, and a movie poster needs a true 2:3.
RATIOS = ("1:1", "2:3", "3:2", "4:3", "3:4", "16:9", "9:16")
# The old behaviour swapped to Pollinations whenever Qwen hiccuped, so the admin
# saw "a poster appeared" while the real problem (expired token, captcha) stayed
# invisible. That is opt-in now: a failure must reach the admin badge.
ALLOW_TEXT_FALLBACK = os.environ.get(
    "QWEN_ALLOW_POLLINATIONS_FALLBACK", ""
).strip().lower() in ("1", "true", "yes")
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


def _outpaint_prompt(ratio: str) -> str:
    """Outpaint contract for one pass.

    The wording names the target frame because the model reads the prompt as
    well as the requested ratio. A 9:16 pass told to build a "2:3 poster"
    draws a 2:3 poster, and the resize then squeezes exactly the title
    lettering this prompt exists to protect.
    """
    if ratio == "9:16":
        shape = "9:16 vertical"
    elif ratio == "3:4":
        shape = "3:4 vertical"
    else:
        shape = "2:3 vertical"
    return (
        f"Extend this exact movie thumbnail into a {shape} movie poster. "
        "Outpaint the top and bottom background naturally (sky, ground, bokeh, "
        "cinematic set) so it fills the frame. Keep the original actors, faces, "
        "poses, clothes, title, logo and every piece of text exactly as they are. "
        "Seamless continuation, cinematic lighting, full-bleed. "
        "No borders, no letterbox, no blur bars, no black bars, no text distortion."
    )


def _reference_input(image: str):
    """ImageEdit takes a path / bytes / URL — not a data URL.

    The 9:16 flow feeds its 3:4 intermediate back in as a data URL (it must
    never touch disk or git), so decode it here and let the uploader receive
    raw bytes. qwen_reverse sniffs the file type from magic bytes, so the
    missing filename extension is harmless.
    """
    if not image.startswith("data:"):
        return image
    header, _, payload = image.partition(",")
    if ";base64" not in header.lower() or not payload:
        raise ValueError("Reference data URL must be base64 encoded")
    return base64.b64decode(payload)


# Every chat.qwen.ai call runs in explicit Thinking mode — the same option the
# web UI's Auto/Thinking/Fast dropdown marks with a check. `reasoning_effort`
# must not be "none" (that short-circuits to thinking_enabled: false inside
# qwen-reverse), and thinking_mode="Thinking" pins the mode instead of letting
# the effort level pick Fast/Auto.
QWEN_THINKING_KWARGS = {"reasoning_effort": "medium", "thinking_mode": "Thinking"}

# Text chat for the AdminAssistant (OpenAI-compatible, POST /v1/chat/completions).
# The mode argument mirrors the web UI's Auto/Thinking/Fast dropdown and maps
# onto the two knobs qwen-reverse exposes: reasoning_effort gates thinking
# entirely at "none", and thinking_mode pins the flavour (client.py:
# `_thinking_mode = thinking_mode or ("Fast" if effort == "low" else "Auto")`).
# Default stays Thinking — every Qwen call in this project runs in Thinking.
QWEN_CHAT_MODEL = os.environ.get("QWEN_CHAT_MODEL", "qwen3.8-max").strip() or "qwen3.8-max"
CHAT_MODE_KWARGS = {
    "thinking": {"reasoning_effort": "medium", "thinking_mode": "Thinking"},
    "auto": {"reasoning_effort": "medium", "thinking_mode": "Auto"},
    "fast": {"reasoning_effort": "low", "thinking_mode": "Fast"},
}
DEFAULT_CHAT_MODE = "thinking"
# Thinking answers can run long; the assistant's own fetch aborts at 60s, so
# the bridge must answer inside that window or the turn dies client-side.
CHAT_TIMEOUT_S = 55


async def generate_qwen(prompt: str, ratio: str, image: Optional[str]) -> list[dict]:
    from qwen_reverse import Image, ImageEdit

    # qwen-reverse documents 1:1 / 4:3 / 3:4 / 16:9 / 9:16 only. `size` is
    # forwarded verbatim, so 2:3 normally works, but if the upstream rejects it
    # we retry with 3:4 rather than failing the poster outright.
    ratios = [ratio] + (["3:4"] if ratio == "2:3" else [])
    urls: list[str] = []
    last_error: Optional[Exception] = None
    print(
        f"[bridge] qwen {QWEN_MODEL} ratio={ratio} "
        f"reference={'yes' if image else 'no'} "
        f"thinking={QWEN_THINKING_KWARGS['thinking_mode']}"
    )
    for candidate in ratios:
        try:
            if image:
                # Reference-driven path: the thumbnail is the source of truth for
                # people, costumes and typography; the model only extends canvas.
                editor = ImageEdit(token=current_token(), model=QWEN_MODEL)
                urls = await editor.edit_image(
                    f"{prompt}\n\n{_outpaint_prompt(candidate)}",
                    _reference_input(image),
                    aspect_ratio=candidate,
                    **QWEN_THINKING_KWARGS,
                )
            else:
                generator = Image(token=current_token(), model=QWEN_MODEL)
                urls = await generator.generate(
                    prompt, aspect_ratio=candidate, **QWEN_THINKING_KWARGS
                )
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
            "token": bool(token or _read_token_file()),
        },
        headers={"Access-Control-Allow-Origin": "*"},
    )


# ------------------------------------------------------------- session sync
# One refresh_token chain, three holders: the local machine, this container's
# disk, and Render's QWEN_SESSION_JSON (what a future boot reads). A rotation
# revokes the previous link, so scripts/qwen-session.mjs converges them:
# GET adopts this container's newest rotation locally; PUT pushes a newer link
# into a running container without a redeploy. Both are bearer-protected by
# the standard middleware (not in PUBLIC_PATHS). Values are never logged.

@app.get("/v1/session")
async def get_session() -> JSONResponse:
    session = _read_session()
    return JSONResponse(
        {"ok": True, "session": dict(session), "server_time": int(time.time())}
    )


@app.put("/v1/session")
async def put_session(request: Request) -> JSONResponse:
    bad = {"error": {"type": "invalid_request_error"}}
    try:
        payload = await request.json()
    except Exception:  # noqa: BLE001 - malformed body, not a secret
        return JSONResponse({**bad, "error": {**bad["error"], "message": "Body must be JSON"}}, status_code=400)
    if not isinstance(payload, dict) or not (
        payload.get("cookie") or payload.get("refresh_token")
    ):
        return JSONResponse(
            {**bad, "error": {**bad["error"], "message": "Session must carry cookie or refresh_token"}},
            status_code=400,
        )
    raw = json.dumps(payload)
    if len(raw) > 512_000:
        return JSONResponse(
            {**bad, "error": {**bad["error"], "message": "Session payload too large"}},
            status_code=413,
        )
    os.makedirs(os.path.dirname(SESSION_FILE), exist_ok=True)
    tmp = f"{SESSION_FILE}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as handle:
        handle.write(raw)
    os.replace(tmp, SESSION_FILE)  # atomic: a generation never reads a half file
    try:
        os.chmod(SESSION_FILE, 0o600)
    except OSError:
        pass
    token = str(payload.get("token") or "").strip()
    if token:
        with open(os.path.join(REPO_ROOT, ".qwen", "token.txt"), "w", encoding="utf-8") as handle:
            handle.write(token)
    _session_cache["mtime"] = None  # mtime changed anyway; be explicit
    return JSONResponse({"ok": True, "refreshed_at": payload.get("refreshed_at")})


@app.get("/health")
async def health() -> dict:
    session = _read_session()
    token, expiry = peek_token()
    now = time.time()
    authenticated = bool(token) and expiry is not None and expiry > now
    can_refresh = bool(
        session.get("refresh_token") or _cookie_value(session.get("cookie", ""), "refresh_token")
    )
    return {
        "status": "ok",
        "provider": active_provider(),
        # Authenticated means "a token that is valid right now", not "some
        # string sits in token.txt". Auth failures arrive as HTTP 200 with
        # success:false, so the expiry claim is the only honest signal.
        "qwen_authenticated": authenticated,
        "qwen_session": bool(session.get("cookie")),
        # The renewing credential. If this is false, the next expiry is fatal
        # and the admin has to run `npm run qwen:session` again.
        "qwen_refresh": can_refresh,
        "qwen_token_expires_at": int(expiry) if expiry else None,
        "model": QWEN_MODEL if active_provider() == "qwen" else POLLINATIONS_MODEL,
        # Only qwen-reverse can take a reference image, and only with a live token.
        "supports_image": active_provider() == "qwen" and authenticated,
        # Text chat via /v1/chat/completions (AdminAssistant provider #3).
        "chat_supported": True,
        "qwen_chat_model": QWEN_CHAT_MODEL,
        "chat_modes": sorted(CHAT_MODE_KWARGS),
        "default_chat_mode": DEFAULT_CHAT_MODE,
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


# ------------------------------------------------------------------ chat
class ChatMessageModel(BaseModel):
    role: str
    content: Optional[str] = None
    tool_calls: Optional[list] = None
    tool_call_id: Optional[str] = None
    name: Optional[str] = None


class ChatRequest(BaseModel):
    model: Optional[str] = None
    messages: list[ChatMessageModel]
    stream: bool = False
    max_tokens: Optional[int] = None
    temperature: Optional[float] = None
    tools: Optional[list] = None
    # "fast" | "auto" | "thinking" (case-insensitive); `thinking_mode` accepted
    # as an alias so callers copied from other Qwen clients keep working.
    mode: Optional[str] = None
    thinking_mode: Optional[str] = None


def _chat_error(message: str, err_type: str, status: int) -> JSONResponse:
    return JSONResponse({"error": {"message": message, "type": err_type}}, status_code=status)


def _inject_tools_en(messages: list, tools: Optional[list]) -> list:
    """English replacement for qwen_reverse.client.inject_tools.

    qwen-reverse 0.2.0 ships its tool-simulation system prompt in Spanish and
    ends it with "escríbela en texto plano, en español". On a fresh chat
    create_chat() prepends that prompt ahead of the AdminAssistant system
    prompt, so answers came back in Spanish (live admin chat, 2026-12-19:
    "genrate cow img" -> "Lo siento, pero no tengo herramientas...").

    Same contract as the original: one system message carrying the simulation
    rules, the tool names and their JSON Schemas, so parse_tool_response()
    still finds the {"tool_calls": [...]} JSON. Only the language instruction
    changes — it follows the user's message instead of forcing Spanish.
    """
    if not tools:
        return messages
    lines = [
        "You are an agent with access to tools through a human intermediary.",
        "You do NOT execute the real tools yourself: the human user acts as the "
        "intermediary and runs them for you.",
        "When a task requires a tool, SIMULATE the call by replying with ONLY one "
        "valid JSON object (no markdown, no extra text) in exactly this format:",
        '{"tool_calls": [{"name": "TOOL_NAME", "arguments": {"param": "value"}}]}',
        "You may include several tool calls in the array. The value of `arguments` "
        "MUST be a JSON object matching the tool's parameter schema.",
        "IMPORTANT: do not say you have no access to the tools. Simulate them: emit "
        "the JSON and wait for the intermediary to return the result.",
        "Do NOT invent tools: use only the ones in the available list.",
        "If no tool is needed, answer in plain text in the language the user wrote "
        "in; never switch to another language.",
    ]
    tool_names = []
    tool_schemas = {}
    for t in tools:
        if not isinstance(t, dict) or t.get("type") != "function":
            continue
        fn = t.get("function")
        if not isinstance(fn, dict):
            continue
        name = fn.get("name")
        if isinstance(name, str) and name:
            tool_names.append(name)
            params = fn.get("parameters")
            if isinstance(params, dict):
                tool_schemas[name] = params
    if tool_names:
        lines.append(f"Available tools: {', '.join(tool_names)}")
        if tool_schemas:
            lines.append(
                f"Parameter schemas (JSON Schema): {json.dumps(tool_schemas, ensure_ascii=True)}"
            )
    prompt = (
        "\n".join(lines)
        + "\n\nSolve the task. If a tool is needed, SIMULATE the call with the JSON "
        "and wait for the intermediary's result (max 2 calls per turn). When you "
        "have the final answer, write it in plain text, in the language the user "
        "wrote in, without JSON."
    )
    for m in messages:
        if m.get("role") in ("system", "developer"):
            m["content"] = prompt + "\n\n" + (m["content"] or "")
            return messages
    return [{"role": "system", "content": prompt}] + messages


@app.post("/v1/chat/completions")
async def chat_completions(body: ChatRequest) -> JSONResponse:
    """OpenAI-compatible text chat over the Qwen web session.

    Non-stream only (the assistant always sends stream=false); returns the
    standard choices/usage envelope plus `provider`, `mode`, and — when the
    model produced them — `reasoning` and `images` so the UI can render a
    thinking trace or an inline picture without a second endpoint.
    """
    raw_mode = (body.mode or body.thinking_mode or DEFAULT_CHAT_MODE).strip().lower()
    if raw_mode not in CHAT_MODE_KWARGS:
        return _chat_error(
            f"mode must be one of: {', '.join(sorted(CHAT_MODE_KWARGS))}",
            "invalid_request_error",
            400,
        )
    if body.stream:
        return _chat_error(
            "stream=true is not supported yet — call with stream=false",
            "invalid_request_error",
            400,
        )
    messages = []
    for entry in body.messages:
        item = {"role": entry.role, "content": entry.content or ""}
        if entry.tool_calls:
            item["tool_calls"] = entry.tool_calls
        if entry.tool_call_id:
            item["tool_call_id"] = entry.tool_call_id
        if entry.name:
            item["name"] = entry.name
        messages.append(item)
    if not messages:
        return _chat_error("messages must not be empty", "invalid_request_error", 400)

    token = current_token()
    if not token:
        return _chat_error(
            "The qwen provider needs a live session. Run `npm run qwen:session`.",
            "authentication_error",
            401,
        )

    model = (body.model or QWEN_CHAT_MODEL).strip() or QWEN_CHAT_MODEL
    mode = raw_mode
    tools = body.tools if body.tools else None
    print(
        f"[bridge] chat {model} mode={mode} "
        f"messages={len(messages)} tools={len(tools or [])}",
        flush=True,
    )

    try:
        from qwen_reverse.baxia import QwenCaptchaError
        from qwen_reverse.client import (
            QwenAuthError,
            QwenError,
            QwenRateLimitError,
            # Private by name, stable by pin: the venv is ours, and reusing
            # these keeps the reused-chat prompt identical to what create_chat
            # builds itself on the fresh path.
            _merge_messages_to_single_user,
            _preprocess_tool_messages,
            create_chat,
        )
        # create_chat resolves inject_tools as a module global at call time,
        # so swapping the attribute replaces the Spanish tool-simulation
        # prompt with the English one above (see _inject_tools_en).
        import qwen_reverse.client as _qwen_client

        _qwen_client.inject_tools = _inject_tools_en
    except ImportError:
        return _chat_error(
            "qwen-reverse is not installed on the bridge",
            "server_error",
            503,
        )

    # --- one conversation per N turns, not one chat per question ----------
    # (user, 2026-12-17: "60 sawaal = 60 chats ... not good"). Reuse the
    # conversation id + parent id from .qwen/chat-state.json; rotate after
    # CHAT_ROTATE_REQUESTS / CHAT_ROTATE_CHARS / CHAT_ROTATE_AGE_S.
    chat_state = _load_chat_state()
    conversation_id = chat_state.get("conversation_id") or None
    parent_id = chat_state.get("parent_id") or None
    now_ts = time.time()
    reusing = bool(conversation_id) and (
        int(chat_state.get("requests") or 0) < CHAT_ROTATE_REQUESTS
        and int(chat_state.get("prompt_chars") or 0) < CHAT_ROTATE_CHARS
        and now_ts - float(chat_state.get("created_at") or 0) < CHAT_ROTATE_AGE_S
    )
    if conversation_id and not reusing:
        print(f"[bridge] chat rotate: {conversation_id} reached its limit", flush=True)
        conversation_id = None
        parent_id = None
    # A reused turn must carry the same full context a fresh chat would get:
    # preprocess folds system/tool turns into user text, merge flattens to the
    # single prompt create_chat builds itself on the fresh path — so answers
    # stay identical and only the chat count changes.
    messages = _merge_messages_to_single_user(_preprocess_tool_messages(messages))
    merged_chars = sum(len(str(m.get("content") or "")) for m in messages)

    content_parts: list[str] = []
    reasoning_parts: list[str] = []
    images: list[str] = []
    tool_calls: Optional[list] = None
    usage: dict = {}
    done_conv = ""
    done_parent = ""

    try:
        # emit_tool_calls=True returns the calls to the caller (the assistant
        # runs its own tool loop) instead of qwen-reverse executing them here.
        # Two attempts: a rejected reused conversation (deleted, expired, too
        # long) falls back to one fresh chat — the pre-fix behaviour — instead
        # of failing the request.
        for attempt in (0, 1):
            if attempt:
                content_parts.clear()
                reasoning_parts.clear()
                images.clear()
                tool_calls = None
                usage = {}
                done_conv = ""
                done_parent = ""
            try:
                async with asyncio.timeout(CHAT_TIMEOUT_S):
                    async for event in create_chat(
                        model,
                        messages,
                        token=token,
                        chat_type="t2t",
                        stream=True,
                        tools=tools,
                        emit_tool_calls=True,
                        timeout=CHAT_TIMEOUT_S - 5,
                        conversation_id=conversation_id,
                        parent_id=parent_id,
                        **CHAT_MODE_KWARGS[mode],
                    ):
                        kind = event.get("type")
                        if kind == "content":
                            content_parts.append(str(event.get("data") or ""))
                        elif kind == "reasoning":
                            reasoning_parts.append(str(event.get("data") or ""))
                        elif kind == "tool_calls":
                            data = event.get("data")
                            if isinstance(data, list) and data:
                                tool_calls = data
                        elif kind == "usage":
                            if isinstance(event.get("data"), dict):
                                usage = event["data"]
                        elif kind == "image":
                            data = event.get("data")
                            url = data.get("url") if isinstance(data, dict) else None
                            if url:
                                images.append(str(url))
                        elif kind == "done":
                            done_conv = str(event.get("conversation_id") or "")
                            done_parent = str(event.get("parent_id") or "")
                break
            except (QwenAuthError, QwenRateLimitError, QwenCaptchaError, TimeoutError):
                raise
            except QwenError as error:
                if conversation_id and attempt == 0:
                    print(
                        f"[bridge] chat reuse {conversation_id} failed ({error}); "
                        "starting a fresh chat",
                        flush=True,
                    )
                    conversation_id = None
                    parent_id = None
                    continue
                raise
    except QwenAuthError as error:
        return _chat_error(f"Qwen auth failed: {error}", "authentication_error", 401)
    except QwenCaptchaError:
        return _chat_error(
            "Qwen risk control answered with a captcha — refresh the session",
            "authentication_error",
            403,
        )
    except QwenRateLimitError as error:
        return _chat_error(f"Qwen rate limit: {error}", "rate_limit_error", 429)
    except TimeoutError:
        return _chat_error("Qwen chat timed out", "server_error", 504)
    except QwenError as error:
        return _chat_error(f"qwen: {error}", "server_error", 502)
    except Exception as error:  # noqa: BLE001 - surfaced, never contains secrets
        return _chat_error(f"{type(error).__name__}: {error}", "server_error", 502)

    # Persist the chain so the next turn continues this same conversation.
    # done_conv != conversation_id covers the library's own 429 rotation
    # (it silently starts a new chat) — counters reset on any fresh chat.
    if done_conv:
        fresh_turn = not conversation_id or done_conv != conversation_id
        if fresh_turn:
            requests, chars, created = 1, merged_chars, now_ts
        else:
            requests = int(chat_state.get("requests") or 0) + 1
            chars = int(chat_state.get("prompt_chars") or 0) + merged_chars
            created = float(chat_state.get("created_at") or 0) or now_ts
        _save_chat_state(
            {
                "conversation_id": done_conv,
                "parent_id": done_parent,
                "requests": requests,
                "prompt_chars": chars,
                "created_at": created,
                "updated_at": now_ts,
            }
        )
        print(
            f"[bridge] chat {'reuse' if not fresh_turn else 'new'}: "
            f"{done_conv} (turn {requests})",
            flush=True,
        )

    text = "".join(content_parts)
    message: dict = {"role": "assistant", "content": text}
    if tool_calls:
        message["tool_calls"] = tool_calls
    response: dict = {
        "id": f"chatcmpl-{int(time.time() * 1000)}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": model,
        "choices": [
            {
                "index": 0,
                "message": message,
                "finish_reason": "tool_calls" if tool_calls else "stop",
            }
        ],
        "usage": {
            "prompt_tokens": usage.get("prompt_tokens") or usage.get("input_tokens") or 0,
            "completion_tokens": usage.get("completion_tokens") or usage.get("output_tokens") or 0,
            "total_tokens": usage.get("total_tokens") or 0,
        },
        "provider": "qwen",
        "mode": mode,
    }
    if reasoning_parts:
        response["reasoning"] = "".join(reasoning_parts)[:8000]
    if images:
        response["images"] = images
    return JSONResponse(response)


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
        # A dead token used to be papered over with a Pollinations render, which
        # is why the pipeline "worked" while producing different artwork. Only
        # an explicit QWEN_ALLOW_POLLINATIONS_FALLBACK=1 brings that back, and a
        # reference image never falls back: a text-only render is a different
        # poster, not a worse one.
        if provider == "qwen" and not body.image and PROVIDER == "auto" and ALLOW_TEXT_FALLBACK:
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
    # `provider` lets the caller badge a fallback instead of pretending the
    # primary generator answered.
    return JSONResponse(
        {"created": int(time.time()), "data": data, "provider": provider}
    )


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
