# Qwen bridge on Render (production generator, $0 / no card)

Why: Cloudflare Pages cannot reach `127.0.0.1`, so the local bridge needs a
public HTTPS URL. Render Free web service runs this Docker image 24/7-ish
(15-min idle sleep, ~1 min wake, 750 h/month, no credit card).

## One-time setup (user)

1. Sign up at https://dashboard.render.com/register (email only, no card).
2. **New → Blueprint** → connect GitHub (`engrtarun`) → select this repo
   (`engrtarun/tott`). Render reads `render.yaml` at the repo root.
3. Deploy. Service name: `qwen-bridge` → URL will be
   `https://qwen-bridge.onrender.com`.
4. In the service's **Environment** tab, fill `QWEN_SESSION_JSON` (sync: false):
   paste the full contents of `.qwen/session.json` (refresh_token + cookies —
   gitignored, never committed). `QWEN_BRIDGE_TOKEN` is auto-generated; copy
   its value.
5. Restart the service so the session bootstrap runs.

## Config before push (Pages)

Set on Cloudflare Pages **before** pushing the `image-gen.ts` Qwen-first flip:

- `QWEN_IMAGE_URL` = `https://qwen-bridge.onrender.com`
- `QWEN_IMAGE_TOKEN` = same value as Render's `QWEN_BRIDGE_TOKEN`

## Verify

- `https://qwen-bridge.onrender.com/health` → public JSON,
  `qwen_authenticated: true`, `supports_image: true` (no token needed —
  `/health` is in the bridge's `PUBLIC_PATHS`).
- Admin panel AI badge shows provider `qwen-bridge`, one real poster renders.
- Prior green probes on `tottorignal.pages.dev` stay green.

## Runbook

- **Session revoked / `qwen_authenticated: false`:** re-capture locally
  (`node scripts/qwen-session.mjs capture`, log in once), then paste the new
  `.qwen/session.json` into Render's `QWEN_SESSION_JSON` and restart.
  Render's filesystem is ephemeral — every boot re-bootstraps from that env
  var.
- **Bridge code changes:** `autoDeployTrigger: off`, so redeploy manually
  from the Render dashboard (Deploy tab) — a site push must never restart
  the bridge mid-render.
- **First wake takes ~1 min** after 15 min idle; the admin render request
  just waits (Worker fetch has no wall-time limit; `GENERATE_TIMEOUT_MS` is
  420 s).
