#!/bin/sh
# Boot script for the Render-hosted Qwen bridge.
set -e
cd /app

mkdir -p .qwen

# Render's filesystem is ephemeral: spin-down, redeploy and restart all wipe
# /app, so the captured Qwen session is bootstrapped from the QWEN_SESSION_JSON
# secret on every boot. Refreshes that rotate tokens are written back to
# .qwen/session.json while the instance lives; if Qwen ever revokes the
# refresh_token, re-capture locally (npm run qwen:session) and paste the new
# session.json into the Render dashboard env var.
if [ -n "${QWEN_SESSION_JSON:-}" ] && [ ! -s .qwen/session.json ]; then
  printf '%s' "$QWEN_SESSION_JSON" > .qwen/session.json
  chmod 600 .qwen/session.json
fi

# Bind all interfaces (Render forwards from its load balancer to $PORT on
# 0.0.0.0) — the bridge refuses a non-loopback bind without a bearer token,
# which render.yaml generates as QWEN_BRIDGE_TOKEN.
export QWEN_BRIDGE_HOST="${QWEN_BRIDGE_HOST:-0.0.0.0}"
export QWEN_BRIDGE_PORT="${PORT:-10000}"

exec python scripts/qwen-bridge.py
