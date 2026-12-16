# Qwen image bridge — the live site's generator (Render Free web service,
# $0 / no card). Build context is the repo root because the bridge resolves
# scripts/ and .qwen/ relative to its own location.
FROM python:3.11-slim

# Node 20 — no browser packages. scripts/qwen-session.mjs `ensure` refreshes
# the ~15-minute Qwen access token over plain HTTP (the Playwright import is
# lazy and only runs for `capture`, which stays a local-machine operation).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl xz-utils \
 && curl -fsSL https://nodejs.org/dist/v20.18.1/node-v20.18.1-linux-x64.tar.xz \
    | tar -xJ -C /usr/local --strip-components=1 \
 && apt-get purge -y curl xz-utils \
 && apt-get autoremove -y \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# qwen-reverse 0.2.0 is git-only (PyPI stops at 0.1.6); the local venv runs
# commit ff9bc21 — the exact build the bridge's runtime _events_from_chunk
# patch was verified against (image URL extraction, 2026-12-16). git is only
# needed for this install and is purged in the same layer. python-multipart
# is required because the package registers multipart routes without
# declaring it (same reason scripts/qwen-setup.mjs installs it separately).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl xz-utils git \
 && curl -fsSL https://nodejs.org/dist/v20.18.1/node-v20.18.1-linux-x64.tar.xz \
    | tar -xJ -C /usr/local --strip-components=1 \
 && pip install --no-cache-dir \
    fastapi "uvicorn[standard]" aiohttp pydantic "python-multipart>=0.0.9" \
    "qwen-reverse @ git+https://github.com/AnonymoDGH/Qwen-Reverse.git@ff9bc21ff0c5ffe97f87019ed150eb2c90e658b1" \
 && apt-get purge -y curl xz-utils git \
 && apt-get autoremove -y \
 && rm -rf /var/lib/apt/lists/*

COPY scripts/qwen-bridge.py scripts/qwen-session.mjs ./scripts/
COPY deploy/qwen-bridge/start.sh /app/start.sh
RUN chmod +x /app/start.sh

# Render injects PORT (default 10000); start.sh maps it to QWEN_BRIDGE_PORT.
EXPOSE 10000
CMD ["/app/start.sh"]
