import assert from "node:assert/strict";
import test from "node:test";
import {
  computeFrameCrop,
  formatPlaybackStamp,
  formatScreenshotStamp,
  sanitizeScreenshotTitle,
  screenshotFileName,
} from "../lib/player-capture.ts";
import {
  POPUP_ASPECT,
  POPUP_MARGIN,
  POPUP_MIN_WIDTH,
  computePopupRect,
  movePopupRect,
  popupPrefsFromRect,
  resizePopupRect,
} from "../lib/player-popup.ts";

test("screenshot title sanitises Windows-invalid chars and falls back to Video", () => {
  assert.equal(sanitizeScreenshotTitle("  Movie: Part 1 / Hindi?  "), "Movie Part 1 Hindi");
  assert.equal(sanitizeScreenshotTitle(""), "Video");
  assert.equal(sanitizeScreenshotTitle("..."), "Video");
  assert.equal(sanitizeScreenshotTitle("a".repeat(200)).length, 64);
  assert.equal(sanitizeScreenshotTitle("स्ट्रीट 2"), "स्ट्रीट 2");
});

test("Arc screenshot naming uses system time or playback position", () => {
  const now = new Date(2026, 11, 18, 15, 30, 45);
  assert.equal(formatScreenshotStamp(now), "20261218-153045");
  assert.equal(formatPlaybackStamp(312), "000512");
  assert.equal(formatPlaybackStamp(3723), "010203");
  assert.equal(formatPlaybackStamp(-5), "000000");

  assert.equal(
    screenshotFileName({
      title: "Pushpa 2: The Rule",
      mode: "time",
      format: "jpg",
      now,
      positionSeconds: 312,
    }),
    "Screenshot_20261218-153045.jpg",
  );
  assert.equal(
    screenshotFileName({
      title: "Pushpa 2: The Rule",
      mode: "video",
      format: "png",
      now,
      positionSeconds: 312,
    }),
    "Screenshot_Pushpa 2 The Rule-000512.png",
  );
  assert.equal(
    screenshotFileName({
      title: "???",
      mode: "video",
      format: "jpg",
      now,
      positionSeconds: 65,
    }),
    "Screenshot_Video-000105.jpg",
  );
});

test("frame crop maps CSS rect into captured pixels and clamps to the frame", () => {
  const crop = computeFrameCrop({
    rect: { left: 100, top: 50, width: 640, height: 360 },
    viewportWidth: 1280,
    viewportHeight: 720,
    frameWidth: 2560,
    frameHeight: 1440,
  });
  assert.deepEqual(crop, { sx: 200, sy: 100, sw: 1280, sh: 720 });

  const clamped = computeFrameCrop({
    rect: { left: -20, top: -10, width: 200, height: 100 },
    viewportWidth: 1000,
    viewportHeight: 500,
    frameWidth: 1000,
    frameHeight: 500,
  });
  assert.deepEqual(clamped, { sx: 0, sy: 0, sw: 180, sh: 90 });

  assert.equal(
    computeFrameCrop({
      rect: { left: 10, top: 10, width: 0, height: 100 },
      viewportWidth: 1000,
      viewportHeight: 500,
      frameWidth: 1000,
      frameHeight: 500,
    }),
    null,
  );
  assert.equal(
    computeFrameCrop({
      rect: { left: 10, top: 10, width: 100, height: 100 },
      viewportWidth: 1000,
      viewportHeight: 500,
      frameWidth: 0,
      frameHeight: 500,
    }),
    null,
  );
});

test("mini popup defaults to bottom-right like the previous fixed card", () => {
  const rect = computePopupRect({ viewportWidth: 1280, viewportHeight: 720 });
  assert.equal(rect.width, 380);
  assert.equal(rect.height, 380 * POPUP_ASPECT);
  assert.equal(rect.left, 1280 - 380 - 16);
  assert.equal(rect.top, 720 - 380 * POPUP_ASPECT - 16);

  const narrow = computePopupRect({ viewportWidth: 390, viewportHeight: 844 });
  assert.equal(narrow.width, 358);
  assert.equal(narrow.left, 16);
  assert.ok(narrow.top + narrow.height <= 844 - 16);
});

test("mini popup clamps persisted size and tiny viewports", () => {
  const tooSmall = computePopupRect({
    viewportWidth: 800,
    viewportHeight: 600,
    width: 50,
  });
  assert.equal(tooSmall.width, POPUP_MIN_WIDTH);

  const tiny = computePopupRect({ viewportWidth: 180, viewportHeight: 120 });
  assert.ok(tiny.width <= 180 - POPUP_MARGIN * 2);
  assert.ok(tiny.height <= 120 - POPUP_MARGIN * 2);
  assert.ok(tiny.left >= POPUP_MARGIN);
  assert.ok(tiny.top >= POPUP_MARGIN);
});

test("mini popup drag clamps inside the viewport and keeps size", () => {
  const start = computePopupRect({ viewportWidth: 1280, viewportHeight: 720 });
  const moved = movePopupRect(start, -2000, -2000, 1280, 720);
  assert.equal(moved.left, POPUP_MARGIN);
  assert.equal(moved.top, POPUP_MARGIN);
  assert.equal(moved.width, start.width);

  const opposite = movePopupRect(start, 2000, 2000, 1280, 720);
  assert.equal(opposite.left, 1280 - start.width - POPUP_MARGIN);
  assert.equal(opposite.top, 720 - start.height - POPUP_MARGIN);
});

test("mini popup <-> resize keeps 16:9 and stays inside the viewport", () => {
  const start = computePopupRect({ viewportWidth: 1280, viewportHeight: 720 });
  const smaller = resizePopupRect(start, -100, 0, 1280, 720);
  assert.equal(smaller.width, start.width - 100);
  assert.ok(Math.abs(smaller.height - smaller.width * POPUP_ASPECT) < 1e-9);
  assert.equal(smaller.left, start.left);
  assert.equal(smaller.top, start.top);

  const minClamped = resizePopupRect(smaller, -5000, -5000, 1280, 720);
  assert.equal(minClamped.width, POPUP_MIN_WIDTH);

  const growClamped = resizePopupRect(minClamped, 5000, 5000, 1280, 720);
  assert.ok(growClamped.width <= 1280 - minClamped.left - POPUP_MARGIN);
  assert.ok(growClamped.top + growClamped.height <= 720 - POPUP_MARGIN + 1e-6);
});

test("popup prefs round-trip through normalised x/y", () => {
  const vw = 1280;
  const vh = 720;
  const start = computePopupRect({ viewportWidth: vw, viewportHeight: vh });
  const moved = movePopupRect(start, -400, -220, vw, vh);
  const prefs = popupPrefsFromRect(moved, vw, vh);
  assert.equal(prefs.popupWidth, Math.round(moved.width));
  assert.ok(prefs.popupX !== null && prefs.popupX >= 0 && prefs.popupX <= 1);
  assert.ok(prefs.popupY !== null && prefs.popupY >= 0 && prefs.popupY <= 1);

  const restored = computePopupRect({
    viewportWidth: vw,
    viewportHeight: vh,
    width: prefs.popupWidth,
    x: prefs.popupX,
    y: prefs.popupY,
  });
  assert.ok(Math.abs(restored.left - moved.left) < 0.01);
  assert.ok(Math.abs(restored.top - moved.top) < 0.01);
  assert.equal(Math.round(restored.width), Math.round(moved.width));
});
