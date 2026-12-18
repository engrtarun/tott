// Pure geometry helpers for the Arc Player style mini / pop-up player.
//
// Arc's PopupPlayService remembers the last popup width and lets the viewer
// drag/resize the floating window. The web mini player mirrors that with a
// 16:9 rect clamped to the viewport; these helpers stay DOM-free so they can be
// unit tested under node.

export const POPUP_ASPECT = 9 / 16;
export const POPUP_MIN_WIDTH = 200;
export const POPUP_MARGIN = 8;
export const POPUP_DEFAULT_INSET = 16;
export const POPUP_MAX_WIDTH = 380;

export interface PopupRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PopupPrefs {
  popupWidth: number | null;
  popupX: number | null;
  popupY: number | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Resolve the persisted popup prefs into a concrete rect for the current
 * viewport. `x`/`y` are normalised [0..1] inside the free drag area so the
 * popup stays on screen after rotation / window resize (null = default
 * bottom-right, matching the previous fixed `bottom-4 right-4` placement).
 */
export function computePopupRect(input: {
  viewportWidth: number;
  viewportHeight: number;
  width?: number | null;
  x?: number | null;
  y?: number | null;
}): PopupRect {
  const vw = Math.max(1, finiteOr(input.viewportWidth, 1));
  const vh = Math.max(1, finiteOr(input.viewportHeight, 1));

  const maxWidthByViewport = Math.max(120, vw - POPUP_MARGIN * 2);
  const maxWidthByHeight = Math.max(
    120,
    (vh - POPUP_MARGIN * 2) / POPUP_ASPECT,
  );
  const maxWidth = Math.max(
    1,
    Math.min(maxWidthByViewport, maxWidthByHeight),
  );
  const minWidth = Math.min(POPUP_MIN_WIDTH, maxWidth);
  const defaultWidth = Math.min(
    POPUP_MAX_WIDTH,
    Math.max(120, vw - POPUP_DEFAULT_INSET * 2),
  );
  const requestedWidth =
    typeof input.width === 'number' && Number.isFinite(input.width)
      ? input.width
      : defaultWidth;
  const width = clamp(requestedWidth, minWidth, maxWidth);
  const height = width * POPUP_ASPECT;

  const maxLeft = Math.max(POPUP_MARGIN, vw - width - POPUP_MARGIN);
  const maxTop = Math.max(POPUP_MARGIN, vh - height - POPUP_MARGIN);

  let left: number;
  if (typeof input.x === 'number' && Number.isFinite(input.x)) {
    left = POPUP_MARGIN + clamp(input.x, 0, 1) * (maxLeft - POPUP_MARGIN);
  } else {
    left = clamp(vw - width - POPUP_DEFAULT_INSET, POPUP_MARGIN, maxLeft);
  }

  let top: number;
  if (typeof input.y === 'number' && Number.isFinite(input.y)) {
    top = POPUP_MARGIN + clamp(input.y, 0, 1) * (maxTop - POPUP_MARGIN);
  } else {
    top = clamp(vh - height - POPUP_DEFAULT_INSET, POPUP_MARGIN, maxTop);
  }

  return { left, top, width, height };
}

/** Move (drag) a popup rect while keeping it inside the viewport margins. */
export function movePopupRect(
  start: PopupRect,
  dx: number,
  dy: number,
  viewportWidth: number,
  viewportHeight: number,
): PopupRect {
  const vw = Math.max(1, finiteOr(viewportWidth, 1));
  const vh = Math.max(1, finiteOr(viewportHeight, 1));
  const maxLeft = Math.max(POPUP_MARGIN, vw - start.width - POPUP_MARGIN);
  const maxTop = Math.max(POPUP_MARGIN, vh - start.height - POPUP_MARGIN);
  return {
    left: clamp(start.left + finiteOr(dx, 0), POPUP_MARGIN, maxLeft),
    top: clamp(start.top + finiteOr(dy, 0), POPUP_MARGIN, maxTop),
    width: start.width,
    height: start.height,
  };
}

/**
 * Resize from the bottom-right `<->` handle while keeping the 16:9 aspect and
 * the top-left corner anchored. Horizontal or vertical drag both work; the
 * dominant axis drives the width so a diagonal corner drag feels natural.
 */
export function resizePopupRect(
  start: PopupRect,
  dx: number,
  dy: number,
  viewportWidth: number,
  viewportHeight: number,
): PopupRect {
  const vw = Math.max(1, finiteOr(viewportWidth, 1));
  const vh = Math.max(1, finiteOr(viewportHeight, 1));
  const availableWidth = Math.max(
    120,
    Math.min(
      vw - start.left - POPUP_MARGIN,
      (vh - start.top - POPUP_MARGIN) / POPUP_ASPECT,
    ),
  );
  const minWidth = Math.min(POPUP_MIN_WIDTH, availableWidth);
  const horizontalDelta = finiteOr(dx, 0);
  const verticalDelta = finiteOr(dy, 0) / POPUP_ASPECT;
  const delta =
    Math.abs(horizontalDelta) >= Math.abs(verticalDelta)
      ? horizontalDelta
      : verticalDelta;
  const width = clamp(start.width + delta, minWidth, availableWidth);
  return {
    left: start.left,
    top: start.top,
    width,
    height: width * POPUP_ASPECT,
  };
}

/** Serialise a concrete rect back into persisted normalised prefs. */
export function popupPrefsFromRect(
  rect: PopupRect,
  viewportWidth: number,
  viewportHeight: number,
): PopupPrefs {
  const vw = Math.max(1, finiteOr(viewportWidth, 1));
  const vh = Math.max(1, finiteOr(viewportHeight, 1));
  const maxLeft = Math.max(POPUP_MARGIN, vw - rect.width - POPUP_MARGIN);
  const maxTop = Math.max(POPUP_MARGIN, vh - rect.height - POPUP_MARGIN);
  const spanX = maxLeft - POPUP_MARGIN;
  const spanY = maxTop - POPUP_MARGIN;
  const round = (value: number) => Math.round(value * 1_000_000) / 1_000_000;
  return {
    popupWidth: Math.round(rect.width),
    popupX: spanX > 1 ? round(clamp((rect.left - POPUP_MARGIN) / spanX, 0, 1)) : 0,
    popupY: spanY > 1 ? round(clamp((rect.top - POPUP_MARGIN) / spanY, 0, 1)) : 0,
  };
}
