#!/usr/bin/env node
/**
 * Qwen web session manager — the missing layer that kept dying every 15 minutes.
 *
 *   npm run qwen:session            # capture: opens a window, log in once
 *   npm run qwen:session -- status  # expiry report, no browser
 *   npm run qwen:session -- ensure  # refresh if <3 min left (idempotent, fast)
 *
 * Why this exists (verified against live endpoints, 2026-12-16):
 *   - The access token is a JWT with `exp` roughly 15 minutes out.
 *   - The long-lived credential is the `refresh_token` cookie (~300 days) and
 *     it is HttpOnly, so `document.cookie` can never see it. That is why the
 *     old `qwen:login` snippet captured a session that stopped working almost
 *     immediately: it saved an expired token and no way to renew it.
 *   - Renewal is `GET https://auth.qwen.ai/api/v2/auths/refresh` with the
 *     refresh_token cookie plus Origin/x-request-origin = https://chat.qwen.ai.
 *     Without Origin it answers `{"code":"Bad_Request","details":"Missing origin"}`.
 *   - Auth failures come back as HTTP 200 with `{"success":false}` in the body,
 *     so callers must check the body, not the status code.
 *
 * Playwright is used for exactly two things: reading HttpOnly cookies out of a
 * real browser context, and (later) driving the same-origin fetch fallback.
 * Generation itself still goes over plain HTTP.
 */
// Engine selection: patchright is a drop-in Playwright replacement with the
// detection leaks patched (Runtime.enable, Console.enable, automation
// command flags — github.com/Kaliiiiiiiiii-Vinyzu/patchright README).
// qwenproxy runs on it, and weselow/Qwen2API#6 live-verified that the
// Aliyun captcha auto-passes in an undetected browser. Fall back to stock
// playwright when patchright is not installed; QWEN_ENGINE=playwright
// forces the old engine for A/B comparison.
// Loaded lazily: `ensure`/`refresh`/`status` are pure HTTP and must run on a
// headless server (Render) where no browser package is installed. Only
// `capture` opens a browser, so only `capture` pays for the import.
let chromium;
let ENGINE = "playwright";
async function loadEngine() {
  if (chromium) return;
  if (process.env.QWEN_ENGINE !== "playwright") {
    try {
      ({ chromium } = await import("patchright"));
      ENGINE = "patchright";
    } catch {
      ({ chromium } = await import("playwright"));
    }
  } else {
    ({ chromium } = await import("playwright"));
  }
}
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import https from "node:https";
import { lookup as dnsLookup } from "node:dns";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const QWEN_DIR = path.join(ROOT, ".qwen");
const PROFILE = path.join(QWEN_DIR, "profile");
const SESSION_FILE = path.join(QWEN_DIR, "session.json");
const TOKEN_FILE = path.join(QWEN_DIR, "token.txt");

const CHAT = "https://chat.qwen.ai";
const REFRESH_URL = "https://auth.qwen.ai/api/v2/auths/refresh";
const REFRESH_BEFORE_MS = 3 * 60 * 1000;
const CAPTURE_TIMEOUT_MS = 15 * 60 * 1000;

const UA_FALLBACK =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const log = (...args) => console.log(...args);

// --------------------------------------------------------------------- utils
async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

/** Write-then-rename so a crash mid-write cannot leave a half session behind. */
async function writeAtomic(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, data, "utf8");
  await rename(tmp, file);
  try {
    await chmod(file, 0o600);
  } catch {
    // Windows ignores POSIX modes; the file is still outside git (.qwen/ is ignored).
  }
}

/** JWT payload without any signature check — we only schedule the refresh. */
function jwtExpiry(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    const exp = Number(claims.exp);
    return Number.isFinite(exp) ? exp : null;
  } catch {
    return null;
  }
}

/** `a=b; c=d` for the cookies a browser would send to chat.qwen.ai. */
function cookieHeader(cookies) {
  return cookies
    .filter((c) => c && c.name && c.value)
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
}

function storedCookies(session) {
  if (Array.isArray(session?.cookies) && session.cookies.length) return session.cookies;
  if (session?.cookie) {
    return session.cookie
      .split(";")
      .map((pair) => pair.trim())
      .filter(Boolean)
      .map((pair) => {
        const index = pair.indexOf("=");
        return { name: pair.slice(0, index), value: pair.slice(index + 1) };
      });
  }
  return [];
}

function refreshToken(session) {
  if (session?.refresh_token) return session.refresh_token;
  return storedCookies(session).find((c) => c.name === "refresh_token")?.value ?? "";
}

function sessionShape(session) {
  const exp = jwtExpiry(session?.token);
  const cookies = storedCookies(session);
  return {
    capturedAt: session?.captured_at ?? null,
    tokenExpiresAt: exp ? new Date(exp * 1000).toISOString() : null,
    tokenExpired: exp ? Date.now() / 1000 >= exp : true,
    secondsLeft: exp ? Math.round(exp - Date.now() / 1000) : null,
    hasRefreshToken: Boolean(refreshToken(session)),
    cookies: cookies.length,
    httpOnlyCookies: cookies.filter((c) => c.httpOnly).length,
    webVersion: session?.web_version ?? null,
    bxVersion: session?.bx_version ?? null,
    userAgent: session?.user_agent ? `${session.user_agent.slice(0, 40)}…` : null,
  };
}

// ------------------------------------------------------------------ captcha
// Both challenge forms and the solve strategy are ported from qwenproxy's
// src/services/captcha-solver.ts (primary source, fetched 2026-12-16):
//   - Aliyun WAF puzzle  = embedded div  (#waf_nc_block), gap found by
//     column-gradient matching on the background canvas pixels.
//   - Baxia challenge    = iframe (_____tmd_____/punish), slider dragged
//     across the full track.
// Both are dragged with human-like easing, because a linear bot drag is
// itself a detection signal.
const WAF_BLOCK = "#waf_nc_block";
const BAXIA_IFRAME =
  'iframe#baxia-dialog-content, iframe[src*="_____tmd_____/punish"], iframe[src*="nocaptcha"]';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Down → eased steps with jitter → up. qwenproxy calls this humanDrag. */
async function humanDrag(page, startX, startY, endX, endY) {
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await sleep(40 + Math.random() * 60);
  const steps = 26 + Math.floor(Math.random() * 14);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const eased = 1 - Math.pow(1 - t, 2.3);
    const x = startX + (endX - startX) * eased + (Math.random() - 0.5) * 1.6;
    const y = startY + (Math.random() - 0.5) * 3;
    await page.mouse.move(x, y);
    await sleep(8 + Math.random() * 16);
  }
  await page.mouse.move(endX, endY ?? startY);
  await sleep(80 + Math.random() * 140);
  await page.mouse.up();
}

/**
 * Fetch a challenge image in Node and return it as a data URL.
 * The custom `lookup` mirrors the browser's --host-resolver-rules: the
 * system-resolved edge for img.alicdn.com times out; a DoH-verified edge
 * answers in <1s (probed 2026-12-16 with curl --resolve).
 */
function fetchBuffer(url, depth = 0) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.get(
      u,
      {
        timeout: 12_000,
        lookup: (hostname, options, callback) => {
          if (hostname === "img.alicdn.com") callback(null, "163.181.81.25", 4);
          else dnsLookup(hostname, options, callback);
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location && depth < 3) {
          res.resume();
          resolve(fetchBuffer(new URL(res.headers.location, u).href, depth + 1));
          return;
        }
        if (status !== 200) {
          res.resume();
          reject(new Error(`HTTP ${status}`));
          return;
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve(Buffer.concat(chunks)));
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("timeout")));
  });
}

async function asDataUrl(url) {
  if (url.startsWith("data:")) return url;
  const buf = await fetchBuffer(url);
  if (buf.length < 100) throw new Error("empty image body");
  const mime =
    buf[0] === 0x89 && buf[1] === 0x50
      ? "image/png"
      : buf[0] === 0xff && buf[1] === 0xd8
        ? "image/jpeg"
        : buf.toString("ascii", 0, 4) === "GIF8"
          ? "image/gif"
          : buf.toString("ascii", 0, 4) === "RIFF"
            ? "image/webp"
            : "image/png";
  return `data:${mime};base64,${buf.toString("base64")}`;
}

/**
 * Read the puzzle images' pixels and find where the gap is. Ported from
 * qwenproxy's computeOffset: alpha-bounds of the piece give its position,
 * column gradients of the background give candidate gap edges, and the
 * best edge-pair wins.
 *
 * The bytes travel Node → data URL → page, for two verified reasons:
 *   - the in-page canvas read dies on cross-origin taint ("canvas has been
 *     tainted by cross-origin data", seen live 2026-12-16), and a data-URL
 *     image can never taint a canvas;
 *   - a page img stuck on the blocked host (spinner) no longer blocks gap
 *     detection, because Node fetches through the working CDN edge directly.
 */
async function wafGapOffset(page) {
  const srcs = await page
    .evaluate(() => {
      const bg = document.querySelector("#aliyunCaptcha-img");
      const piece = document.querySelector("#aliyunCaptcha-puzzle");
      if (!bg || !piece) return null;
      return { bg: bg.src, piece: piece.src };
    })
    .catch(() => null);
  if (!srcs?.bg || !srcs?.piece) return { ok: false, reason: "missing puzzle images" };

  let bgUrl;
  let pieceUrl;
  try {
    [bgUrl, pieceUrl] = await Promise.all([asDataUrl(srcs.bg), asDataUrl(srcs.piece)]);
  } catch (e) {
    return { ok: false, reason: `image fetch failed: ${e.message}` };
  }

  return page.evaluate(async (sources) => {
    const load = (src) =>
      new Promise((resolve) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => resolve(null);
        el.src = src;
        setTimeout(() => resolve(null), 8000);
      });

    return Promise.all([load(sources.bg), load(sources.piece)]).then(([img, piece]) => {
      if (!img || !piece)
        return { ok: false, reason: "puzzle image failed to decode" };

      try {
        const W = img.naturalWidth;
        const H = img.naturalHeight;
        const pW = piece.naturalWidth;
        const pH = piece.naturalHeight;

        const bg = document.createElement("canvas");
        bg.width = W;
        bg.height = H;
        const bgCtx = bg.getContext("2d");
        if (!bgCtx) return { ok: false, reason: "no canvas context" };
        bgCtx.drawImage(img, 0, 0);
        const bgData = bgCtx.getImageData(0, 0, W, H).data;

        const pc = document.createElement("canvas");
        pc.width = pW;
        pc.height = pH;
        const pCtx = pc.getContext("2d");
        if (!pCtx) return { ok: false, reason: "no puzzle canvas context" };
        pCtx.drawImage(piece, 0, 0);
        const pieceData = pCtx.getImageData(0, 0, pW, pH).data;

        let pMinX = pW,
          pMaxX = 0,
          pMinY = pH,
          pMaxY = 0;
        for (let y = 0; y < pH; y++) {
          for (let x = 0; x < pW; x++) {
            if (pieceData[(y * pW + x) * 4 + 3] > 100) {
              if (x < pMinX) pMinX = x;
              if (x > pMaxX) pMaxX = x;
              if (y < pMinY) pMinY = y;
              if (y > pMaxY) pMaxY = y;
            }
          }
        }
        const pieceWidth = pMaxX - pMinX + 1;

        const yStart = pMinY + 5;
        const yEnd = pMaxY - 5;
        const colGradients = new Float32Array(W);
        for (let x = 1; x < W - 1; x++) {
          let grad = 0;
          for (let y = yStart; y <= yEnd; y++) {
            const l = (y * W + x - 1) * 4;
            const r = (y * W + x + 1) * 4;
            grad +=
              Math.abs(bgData[r] - bgData[l]) +
              Math.abs(bgData[r + 1] - bgData[l + 1]) +
              Math.abs(bgData[r + 2] - bgData[l + 2]);
          }
          colGradients[x] = grad;
        }

        let bestX = 0;
        let bestScore = -1;
        const minCandidateX = 30;
        const maxCandidateX = W - pieceWidth - 20;
        for (let candidateX = minCandidateX; candidateX <= maxCandidateX; candidateX++) {
          let leftMax = 0;
          for (let dx = -2; dx <= 2; dx++) {
            const gx = colGradients[candidateX + pMinX + dx] || 0;
            if (gx > leftMax) leftMax = gx;
          }
          let rightMax = 0;
          for (let dx = -3; dx <= 1; dx++) {
            const gx = colGradients[candidateX + pMaxX + dx] || 0;
            if (gx > rightMax) rightMax = gx;
          }
          const pairScore = Math.sqrt(leftMax * rightMax);
          if (pairScore > bestScore) {
            bestScore = pairScore;
            bestX = candidateX;
          }
        }
        return { ok: true, offsetX: bestX - pMinX, W };
      } catch (e) {
        return { ok: false, reason: e.message };
      }
    });
  }, { bg: bgUrl, piece: pieceUrl });
}

let lastWafAttemptAt = 0;
let lastBaxiaAttemptAt = 0;
let wafFailStreak = 0;
let wafReloads = 0;

/**
 * Fingerprint the real client sends. Must run in the MAIN world: patchright
 * evaluates in an isolated world by default, where page globals such as
 * window.baxiaCommon do not exist (patchright-nodejs README). Stock
 * playwright has no third parameter, so the option is passed only on
 * patchright.
 */
function readFingerprint() {
  const uaData = navigator.userAgentData;
  const brands = uaData?.brands?.map((b) => `"${b.brand}";v="${b.version}"`).join(", ") || "";
  return {
    userAgent: navigator.userAgent,
    secChUa: brands,
    secChUaMobile: uaData?.mobile ? "?1" : "?0",
    secChUaPlatform: uaData?.platform ? `"${uaData.platform}"` : "",
    bxVersion: window.baxiaCommon?.version || "",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
  };
}

async function solveWafPuzzle(page) {
  const block = page.locator(WAF_BLOCK);
  if (!(await block.isVisible().catch(() => false))) return false;
  // Cooldown: a failed attempt needs a fresh challenge render anyway, and
  // without this the loop spams the same error every 2s (seen live).
  if (Date.now() - lastWafAttemptAt < 6000) return false;
  lastWafAttemptAt = Date.now();
  log("  [captcha] Aliyun WAF puzzle detected — auto-solving…");

  const offset = await wafGapOffset(page).catch((e) => ({ ok: false, reason: e.message }));
  if (!offset.ok) {
    log(`  [captcha] ${offset.reason}`);
    return false;
  }

  const sliderBox = await page.locator("#aliyunCaptcha-sliding-slider").boundingBox();
  const bodyBox = await page.locator("#aliyunCaptcha-sliding-body").boundingBox();
  if (!sliderBox || !bodyBox) {
    log("  [captcha] slider or track not found — will retry");
    return false;
  }
  const dragPx = offset.offsetX * (bodyBox.width / offset.W);
  const startX = sliderBox.x + sliderBox.width / 2;
  const startY = sliderBox.y + sliderBox.height / 2;
  log(`  [captcha] dragging ${dragPx.toFixed(0)}px…`);
  await humanDrag(page, startX, startY, startX + dragPx, startY);
  await sleep(2000);

  const gone = !(await block.isVisible().catch(() => false));
  if (gone) {
    log("  [captcha] solved.");
    wafFailStreak = 0;
    return true;
  }
  wafFailStreak += 1;
  log("  [captcha] attempt missed — will retry");
  // A dead challenge render (stale tokens, stuck images) never recovers by
  // itself: after three misses, reload for a fresh one. Bounded so a reload
  // loop can never burn the whole capture window.
  if (wafFailStreak >= 3 && wafReloads < 2) {
    wafFailStreak = 0;
    wafReloads += 1;
    log("  [captcha] 3 misses — reloading for a fresh challenge");
    await page.reload({ waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
  }
  return false;
}

async function solveBaxia(page) {
  const iframe = page.locator(BAXIA_IFRAME).first();
  if (!(await iframe.isVisible().catch(() => false))) return false;
  log("  [captcha] baxia challenge detected — auto-solving…");
  try {
    const frame = page.frameLocator(BAXIA_IFRAME);
    const slider = frame.locator(
      '#nc_1_n1z, .btn_slide, .nc_iconfont.btn_slide, span[id*="_n1z"]',
    );
    await slider.waitFor({ state: "visible", timeout: 8000 });
    const sliderBox = await slider.boundingBox();
    if (!sliderBox) return false;
    const trackBox = await frame
      .locator("#nc_1_n1t, .nc_scale")
      .boundingBox()
      .catch(() => null);
    const dragPx = trackBox ? trackBox.width - sliderBox.width : 260;
    const startX = sliderBox.x + sliderBox.width / 2;
    const startY = sliderBox.y + sliderBox.height / 2;
    log(`  [captcha] dragging ${dragPx.toFixed(0)}px…`);
    await humanDrag(page, startX, startY, startX + dragPx, startY);
    await sleep(2000);
    const gone = !(await iframe.isVisible().catch(() => false));
    log(gone ? "  [captcha] solved." : "  [captcha] attempt missed — will retry");
    return gone;
  } catch (e) {
    log(`  [captcha] baxia solve failed: ${e.message}`);
    return false;
  }
}

// ------------------------------------------------------------------ capture
async function capture() {
  await loadEngine();
  await mkdir(QWEN_DIR, { recursive: true });

  log("");
  log("  A browser window is opening. Log in to chat.qwen.ai once.");
  log("  'Access Verification' puzzles are auto-solved (watch [captcha] lines);");
  log("  if the puzzle image itself fails to load, the [net] lines name the URL.");
  log(`  engine: ${ENGINE}`);
  log(`  Waiting up to ${Math.round(CAPTURE_TIMEOUT_MS / 60000)} minutes for the login.`);
  log("");

  const context = await chromium.launchPersistentContext(PROFILE, {
    headless: false,
    viewport: null,
    args: [
      "--disable-blink-features=AutomationControlled",
      "--start-maximized",
      // Verified 2026-12-16: system DNS resolves img.alicdn.com to
      // 49.44.79.236, which times out (the puzzle image spinner), while the
      // CDN's real edges — same answer from AliDNS and Cloudflare DoH — serve
      // the image 200 in <1s (curl --resolve probe). Map the host to a
      // working edge so Access Verification can render.
      "--host-resolver-rules=MAP img.alicdn.com 163.181.81.25",
    ],
  });

  try {
    const page = context.pages()[0] ?? (await context.newPage());
    page.on("console", () => {});

    // Log only failures, only for the hosts the challenge depends on. This is
    // what turns "the spinner never finishes" into a named, fetchable URL.
    const challengeHost = /alicdn|qwen\.ai|awsc|baxia|aliyun|_____tmd_____/i;
    page.on("requestfailed", (req) => {
      const url = req.url();
      if (!challengeHost.test(url)) return;
      log(`  [net] failed: ${url.slice(0, 140)} — ${req.failure()?.errorText ?? "?"}`);
    });
    page.on("response", (res) => {
      if (res.status() < 400) return;
      const url = res.url();
      if (!challengeHost.test(url)) return;
      log(`  [net] ${res.status()}: ${url.slice(0, 140)}`);
    });

    // The persistent profile still holds the OLD refresh_token after a
    // server-side revocation, and the wait loop below only checks cookie
    // PRESENCE — so capture "succeeds" instantly with dead cookies, the login
    // screen never appears, and the refresh proof fails every time (seen
    // 2026-12-18: local + bridge + Render env copies all revoked). Drop stale
    // auth cookies before loading the site: a live web session re-mints
    // refresh_token on its own, otherwise the real login form shows and the
    // user signs in once.
    for (const name of ["refresh_token", "access_token"]) {
      await context.clearCookies({ name }).catch(() => {});
    }

    await page.goto(`${CHAT}/`, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});

    const deadline = Date.now() + CAPTURE_TIMEOUT_MS;
    let cookies = [];
    let sawChallenge = false;
    let closed = false;
    let solving = false;
    for (;;) {
      cookies = await context.cookies().catch(() => []);
      if (cookies.some((c) => c.name === "refresh_token" && c.value)) break;

      // Alibaba's risk gate (baxia / AWSC) intercepts the sign-in itself:
      // "Access Verification — drag to complete the puzzle". Try to solve it
      // ourselves first (qwenproxy's strategy, ported above); the human only
      // needs to intervene if the auto-solve reports a failure.
      // page.url() is a synchronous string getter (Playwright docs), so it
      // cannot be .catch-ed; a closed page throws and is handled below.
      let url = "";
      try {
        url = page.url();
      } catch {
        url = "";
      }
      if (!sawChallenge && (url.includes("/auth") || url.includes("_____tmd_____"))) {
        sawChallenge = true;
        log("");
        log("  Access Verification is up (Alibaba risk control, not Gmail).");
        log("  The script tries to solve it automatically — watch [captcha] lines.");
        log("  If it says the image failed to load, check the [net] lines.");
        log("");
      }

      if (!solving) {
        solving = true;
        try {
          await solveWafPuzzle(page);
          await solveBaxia(page);
        } catch {
          // mid-navigation or closed page; the loop's own checks handle it
        }
        solving = false;
      }

      if (Date.now() > deadline) {
        throw new Error(
          "Timed out waiting for the refresh_token cookie. Log in fully (the composer must be visible), then run capture again.",
        );
      }
      try {
        await page.waitForTimeout(2000);
      } catch {
        closed = true;
        break;
      }
    }
    if (closed) {
      throw new Error(
        "The browser window was closed before login finished. Run `npm run qwen:session` again — the saved profile keeps whatever cookies were already set.",
      );
    }

    // Fingerprint data the real client sends. Read from the page, never hardcoded.
    const fp = await (ENGINE === "patchright"
      ? page.evaluate(readFingerprint, undefined, { isolatedContext: false })
      : page.evaluate(readFingerprint)).catch(() => ({}));

    const webVersion = await fetch(`${CHAT}/api/config`, {
      headers: { version: "0.4.4", source: "web", accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    })
      .then((r) => r.json())
      .then((body) => (typeof body?.version === "string" ? body.version : ""))
      .catch(() => "");

    const rt = cookies.find((c) => c.name === "refresh_token")?.value ?? "";
    const session = {
      version: 2,
      captured_at: Math.floor(Date.now() / 1000),
      // Kept for qwen-bridge.py, which reads these two keys directly.
      cookie: cookieHeader(cookies),
      user_agent: fp.userAgent || UA_FALLBACK,
      refresh_token: rt,
      cookies,
      token: "",
      expires_at: null,
      sec_ch_ua: fp.secChUa || "",
      sec_ch_ua_mobile: fp.secChUaMobile || "?0",
      sec_ch_ua_platform: fp.secChUaPlatform || "",
      web_version: webVersion || "0.4.4",
      bx_version: fp.bxVersion || "2.5.37",
      timezone: fp.timezone || "",
    };

    await writeAtomic(SESSION_FILE, JSON.stringify(session, null, 2));
    log(`  Saved ${cookies.length} cookies (${cookies.filter((c) => c.httpOnly).length} HttpOnly).`);

    // Mint a fresh access token right away: the page's token may already be
    // minutes old, and this proves the refresh path works before we leave.
    const minted = await refresh(session);
    log(`  Access token minted, expires ${minted.expiresAt.toISOString()}.`);

    // Hand the fresh session to Render automatically — the user never wants
    // a manual env-PUT + restart after logging in. Failure is non-fatal:
    // the local session still works and `push` can be re-run any time.
    try {
      await pushSessionToRender();
    } catch (error) {
      log(`  Render push skipped: ${error.message}`);
      log("  Push later with: node scripts/qwen-session.mjs push");
    }
    log("");
    log("  Done. Next: npm run qwen:bridge");
    return { ok: true, ...sessionShape(await readJson(SESSION_FILE)) };
  } finally {
    await context.close().catch(() => {});
  }
}

// ------------------------------------------------------------------ refresh
async function refresh(session) {
  const rt = refreshToken(session);
  if (!rt) {
    throw new Error(
      "No refresh_token in the session. Run `npm run qwen:session` and log in again.",
    );
  }

  const headers = {
    accept: "application/json",
    "content-type": "application/json",
    version: session.web_version || "0.4.4",
    source: "web",
    "x-request-id": crypto.randomUUID(),
    timezone: new Date().toString().replace(/\s*\([^)]*\)\s*$/, ""),
    "x-request-origin": CHAT,
    origin: CHAT,
    cookie: `refresh_token=${rt}`,
    "user-agent": session.user_agent || UA_FALLBACK,
  };
  if (session.sec_ch_ua) {
    headers["sec-ch-ua"] = session.sec_ch_ua;
    headers["sec-ch-ua-mobile"] = session.sec_ch_ua_mobile || "?0";
    if (session.sec_ch_ua_platform) headers["sec-ch-ua-platform"] = session.sec_ch_ua_platform;
  }

  const response = await fetch(REFRESH_URL, {
    headers,
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.json().catch(() => ({}));
  const access = body?.data?.access_token;
  if (!access) {
    // A 200 with success:false is the norm here; surface the upstream reason.
    const detail = body?.data?.details || body?.data?.code || `HTTP ${response.status}`;
    throw new Error(`Refresh failed: ${detail}`);
  }

  const exp = jwtExpiry(access);
  const expiresAt = exp ? new Date(exp * 1000) : new Date(Date.now() + 10 * 60 * 1000);

  const next = {
    ...session,
    token: access,
    expires_at: Math.floor(expiresAt.getTime() / 1000),
    refreshed_at: Math.floor(Date.now() / 1000),
  };

  // Rotation safety (2026-12-17): a refresh can hand back a REPLACEMENT
  // refresh_token — via the body or a Set-Cookie header — and the old one is
  // revoked the moment that response lands. If we keep only the access token,
  // the next ensure() dies with "Token is revoked, please login again" even
  // though nothing is actually wrong with the session. Persist any replacement
  // (field first, because refreshToken() prefers it, plus the cookie string).
  const setCookies =
    typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  let rotated = body?.data?.refresh_token || body?.data?.refreshToken || "";
  for (const sc of setCookies) {
    const m = sc.match(/refresh_token=([^;]+)/);
    if (m && m[1] && m[1] !== rt) {
      rotated = m[1];
      break;
    }
  }
  // Key names only — values are credentials and never get logged.
  const dataKeys = body?.data ? Object.keys(body.data).join(",") : "(no data)";
  log(`  refresh response: data keys [${dataKeys}] set-cookie [${setCookies.map((c) => c.split("=")[0].trim()).join(",") || "none"}]`);
  if (rotated && rotated !== rt) {
    next.refresh_token = rotated;
    next.cookie = /refresh_token=/.test(next.cookie || "")
      ? next.cookie.replace(/refresh_token=[^;]*/, `refresh_token=${rotated}`)
      : `refresh_token=${rotated}; ${next.cookie || ""}`.trim();
    log("  refresh_token rotated by the server — persisted.");
  }

  await writeAtomic(SESSION_FILE, JSON.stringify(next, null, 2));
  await writeAtomic(TOKEN_FILE, access);
  // Persist the rotation everywhere BEFORE returning: Render's env is what the
  // next boot reads, and a running bridge keeps its own copy on disk. Without
  // this, a deploy or spin-down after any rotation boots a revoked token and
  // the only cure is a fresh browser login.
  await syncAfterRotate(next);
  return { token: access, expiresAt };
}

// ------------------------------------------------- session sync (both sides)
// One refresh_token chain, three holders: this machine, the Render container's
// disk, and Render's QWEN_SESSION_JSON (what every future boot starts from).
// A rotation revokes the previous link, so the holders must converge:
//   local refresh  -> PUT the running bridge's disk + Render env (save-only)
//   bridge refresh -> same code path runs here on Render and pushes the env
//   local ensure   -> pull the bridge first and adopt anything newer
// Render's env PUT is save-only (verified against the official API reference
// and live deploys on 2026-12-17), so none of this restarts the bridge.

const ON_RENDER = process.env.RENDER === "true";

async function tempRead(name) {
  const dir = process.env.TEMP || process.env.TMP || "";
  if (!dir) return "";
  try {
    return (await readFile(path.join(dir, name), "utf8")).trim();
  } catch {
    return "";
  }
}

function stripSlash(url) {
  return String(url || "").trim().replace(/\/+$/, "");
}

/** Live bridge base URL: env first, then the local staging file. */
async function bridgeBase() {
  const fromEnv = stripSlash(process.env.QWEN_IMAGE_URL || process.env.QWEN_BRIDGE_URL);
  if (fromEnv) return fromEnv;
  return stripSlash(await tempRead("tott_bridge_url.txt"));
}

async function bridgeBearer() {
  const fromEnv = (process.env.QWEN_IMAGE_TOKEN || process.env.QWEN_BRIDGE_TOKEN || "").trim();
  if (fromEnv) return fromEnv;
  return tempRead("tott_bridge_token.txt");
}

/** Adopt a newer session from the running bridge (it rotates on its own). */
async function pullFromBridge() {
  if (ON_RENDER) return false;
  const base = await bridgeBase();
  const token = await bridgeBearer();
  if (!base || !token) return false;
  try {
    const res = await fetch(`${base}/v1/session`, {
      headers: { authorization: `Bearer ${token}` },
      // Render free tier cold-starts in ~60-90s (measured 85s on
      // 2026-12-18). An 8s budget made every cold pull fail silently, so
      // ensure() fell through to a refresh with a possibly-rotated local
      // copy — the adoption path that exists to prevent stale refreshes
      // never actually ran. One long wait beats a lost rotation.
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) return false; // old bridge without the endpoint, asleep, ...
    const body = await res.json().catch(() => null);
    const remote = body?.session;
    if (!remote || typeof remote !== "object" || !remote.token) return false;
    const local = await readJson(SESSION_FILE, {});
    const remoteAt = Number(remote.refreshed_at || 0);
    if (remoteAt <= Number(local?.refreshed_at || 0)) return false;
    await writeAtomic(SESSION_FILE, JSON.stringify(remote, null, 2));
    await writeAtomic(TOKEN_FILE, String(remote.token));
    log(`  sync: adopted bridge session (refreshed ${new Date(remoteAt * 1000).toISOString()})`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Persist a rotated session everywhere it has to survive:
 *   1. Render's QWEN_SESSION_JSON — the only copy a future boot can read.
 *      Skipped once env_pushed_at >= refreshed_at (no redundant PUTs).
 *   2. The running bridge's disk via PUT /v1/session (local pushes only).
 * Non-fatal everywhere: a failed sync costs a later retry, never the refresh.
 */
async function syncAfterRotate(next) {
  try {
    if (Number(next.env_pushed_at || 0) < Number(next.refreshed_at || 0)) {
      const key = await renderApiKey();
      if (key) {
        const stamped = { ...next, env_pushed_at: next.refreshed_at };
        const res = await fetch(
          `${RENDER_API_BASE}/services/${RENDER_SERVICE}/env-vars/QWEN_SESSION_JSON`,
          {
            method: "PUT",
            headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
            body: JSON.stringify({ value: JSON.stringify(stamped) }),
            signal: AbortSignal.timeout(15_000),
          },
        );
        if (res.ok) {
          next.env_pushed_at = stamped.env_pushed_at;
          await writeAtomic(SESSION_FILE, JSON.stringify(next, null, 2));
          log("  sync: Render env updated (save-only, no redeploy).");
        } else if (res.status === 429) {
          log(
            `  sync: Render env rate-limited (Retry-After ${res.headers.get("retry-after") ?? "?"}s) — next refresh retries.`,
          );
        } else {
          log(`  sync: Render env PUT HTTP ${res.status} — next refresh retries.`);
        }
      }
    }
  } catch (error) {
    log(`  sync: Render env failed: ${String(error?.message || error).slice(0, 140)}`);
  }

  try {
    if (!ON_RENDER) {
      const base = await bridgeBase();
      const token = await bridgeBearer();
      if (base && token) {
        const res = await fetch(`${base}/v1/session`, {
          method: "PUT",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(next),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.ok) log("  sync: running bridge session updated.");
        else if (res.status !== 404) log(`  sync: bridge PUT HTTP ${res.status}`);
      }
    }
  } catch (error) {
    log(`  sync: bridge PUT failed: ${String(error?.message || error).slice(0, 140)}`);
  }
}

/** Idempotent: returns immediately when the token still has >3 minutes. */
async function ensure({ force = false, json = false } = {}) {
  // The bridge rotates the same chain on its side; adopt its newest link
  // BEFORE deciding whether a refresh is needed (local machine only — on
  // Render this would be the bridge pulling itself).
  await pullFromBridge();
  const session = await readJson(SESSION_FILE);
  if (!session) {
    throw new Error("No .qwen/session.json yet. Run `npm run qwen:session` first.");
  }

  const exp = jwtExpiry(session.token);
  const msLeft = exp ? exp * 1000 - Date.now() : -1;
  let refreshed = false;

  if (force || msLeft < REFRESH_BEFORE_MS) {
    await refresh(session);
    refreshed = true;
  } else if (session.token) {
    // The bridge only reads .qwen/token.txt (peek/current_token never open
    // session.json), and Render's ephemeral disk wipes that file on every
    // boot. Without this, a boot with a still-valid session token left the
    // file missing and every request answered 401 until the token dropped
    // under 3 minutes and the refresh path finally ran.
    await writeAtomic(TOKEN_FILE, session.token);
  }

  const fresh = await readJson(SESSION_FILE);
  const freshExp = jwtExpiry(fresh?.token);
  const result = {
    ok: true,
    refreshed,
    expiresAt: freshExp ? new Date(freshExp * 1000).toISOString() : null,
    secondsLeft: freshExp ? Math.round(freshExp - Date.now() / 1000) : null,
  };
  if (json) log(JSON.stringify(result));
  else log(`  token ${refreshed ? "refreshed" : "still valid"} — expires ${result.expiresAt}`);
  return result;
}

// ------------------------------------------------------------------- status
async function status({ json = false } = {}) {
  const session = await readJson(SESSION_FILE);
  if (!session) {
    const result = { ok: false, reason: "no session.json — run npm run qwen:session" };
    if (json) log(JSON.stringify(result));
    else log(`\n  ${result.reason}\n`);
    return result;
  }
  const shape = sessionShape(session);
  if (json) {
    log(JSON.stringify(shape));
    return shape;
  }
  log("");
  log(`  session captured : ${shape.capturedAt ? new Date(shape.capturedAt * 1000).toISOString() : "-"}`);
  log(`  access token     : ${shape.tokenExpiresAt ?? "-"} (${shape.secondsLeft ?? "-"}s left)`);
  log(`  refresh_token    : ${shape.hasRefreshToken ? "present" : "MISSING — re-capture"}`);
  log(`  cookies          : ${shape.cookies} (${shape.httpOnlyCookies} HttpOnly)`);
  log(`  web version      : ${shape.webVersion ?? "-"}   bx-v: ${shape.bxVersion ?? "-"}`);
  log("");
  return shape;
}

// ------------------------------------------------------------------ push
const RENDER_API_BASE = "https://api.render.com/v1";
const RENDER_SERVICE = "srv-dchcbiavcj2c73al2rdg";

/** Render API key from the env, else the local temp file. Never logged. */
async function renderApiKey() {
  const fromEnv = (process.env.RENDER_API_KEY || "").trim();
  if (fromEnv) return fromEnv;
  const temp = process.env.TEMP || process.env.TMP || "";
  if (!temp) return "";
  try {
    const value = await readFile(path.join(temp, "render_api_key.txt"), "utf8");
    return value.trim();
  } catch {
    return "";
  }
}

/**
 * PUT the captured session into Render's QWEN_SESSION_JSON and redeploy, so
 * the live bridge picks it up without a dashboard visit (start.sh bootstraps
 * .qwen/session.json from that env var on every boot). Response bodies are
 * never printed: the PUT response echoes the session JSON itself.
 */
async function pushSessionToRender() {
  const key = await renderApiKey();
  if (!key) {
    throw new Error("no RENDER_API_KEY and no render_api_key.txt in TEMP");
  }
  const session = await readJson(SESSION_FILE);
  if (!session) throw new Error("no session.json to push - run capture first");

  const headers = {
    authorization: `Bearer ${key}`,
    "content-type": "application/json",
  };
  const put = await fetch(
    `${RENDER_API_BASE}/services/${RENDER_SERVICE}/env-vars/QWEN_SESSION_JSON`,
    {
      method: "PUT",
      headers,
      body: JSON.stringify({ value: JSON.stringify(session) }),
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (!put.ok) throw new Error(`Render env PUT failed (HTTP ${put.status})`);
  log("  Render: QWEN_SESSION_JSON updated.");

  const deploy = await fetch(
    `${RENDER_API_BASE}/services/${RENDER_SERVICE}/deploys`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (!deploy.ok) throw new Error(`Render deploy trigger failed (HTTP ${deploy.status})`);
  log("  Render: redeploy triggered (bridge restarts in ~2-3 min).");
  return { pushed: true };
}

// --------------------------------------------------------------------- main
const argv = process.argv.slice(2);
const command = argv.find((arg) => !arg.startsWith("-")) ?? "capture";
const json = argv.includes("--json");

try {
  if (command === "capture") await capture();
  else if (command === "push") {
    const result = await pushSessionToRender();
    if (json) log(JSON.stringify(result));
  } else if (command === "ensure") await ensure({ force: argv.includes("--force"), json });
  else if (command === "sync") {
    // Pull the bridge's newest rotation, refresh locally if still needed, and
    // push both directions. Safe to run from a cron: idempotent, non-fatal.
    await pullFromBridge();
    await ensure({ force: false, json });
    // ensure() only pushes the env when IT rotates. After adopting the
    // bridge's rotation the env can still be stale (the bridge's own env push
    // may have failed), so push explicitly here — syncAfterRotate debounces on
    // env_pushed_at >= refreshed_at, so this is a no-op when the env is current.
    const adopted = await readJson(SESSION_FILE);
    if (adopted && Number(adopted.env_pushed_at || 0) < Number(adopted.refreshed_at || 0)) {
      await syncAfterRotate(adopted);
    }
  } else if (command === "status") await status({ json });
  else {
    log("usage: node scripts/qwen-session.mjs [capture|push|sync|status|ensure] [--json] [--force]");
    process.exitCode = 2;
  }
} catch (error) {
  if (json) log(JSON.stringify({ ok: false, error: error.message }));
  else log(`\n  ${error.message}\n`);
  process.exitCode = 1;
}
