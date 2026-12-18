// Screenshot capture for the custom YouTube player.
//
// Arc Player grabs its native video surface (TextureView) and saves it as
// `Screenshot_<title>-HHMMSS.jpg` / `Screenshot_<yyyyMMdd-HHmmss>.jpg`. On the
// web the YouTube player lives in a cross-origin iframe, so its pixels cannot
// be read directly. Instead we capture the current tab via getDisplayMedia
// (the browser composites the iframe for us) and crop the player shell rect.
//
// The pure naming + crop helpers live at the top with no DOM access so the
// node test runner can import this module safely.

export type ScreenshotNameMode = 'time' | 'video';
export type ScreenshotFormat = 'jpg' | 'png';

const MAX_TITLE_LENGTH = 64;

function pad2(value: number): string {
  return String(Math.max(0, Math.floor(value))).padStart(2, '0');
}

/** Arc-style safe file title: strip characters Windows rejects, fallback "Video". */
export function sanitizeScreenshotTitle(raw: string): string {
  const cleaned = String(raw ?? '')
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!cleaned) return 'Video';
  const clipped = cleaned.slice(0, MAX_TITLE_LENGTH).replace(/[.\s]+$/g, '').trim();
  return clipped || 'Video';
}

/** Local system-time stamp used by Arc's default screenshot naming: yyyyMMdd-HHmmss. */
export function formatScreenshotStamp(now: Date): string {
  const year = now.getFullYear();
  const month = pad2(now.getMonth() + 1);
  const day = pad2(now.getDate());
  const hours = pad2(now.getHours());
  const minutes = pad2(now.getMinutes());
  const seconds = pad2(now.getSeconds());
  return `${year}${month}${day}-${hours}${minutes}${seconds}`;
}

/** Playback-position stamp for Arc's "Video name and playback time" mode: HHMMSS. */
export function formatPlaybackStamp(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return `${pad2(hours)}${pad2(minutes)}${pad2(secs)}`;
}

export function screenshotFileName(input: {
  title: string;
  mode: ScreenshotNameMode;
  format: ScreenshotFormat;
  now: Date;
  positionSeconds: number;
}): string {
  const extension = input.format === 'png' ? 'png' : 'jpg';
  if (input.mode === 'video') {
    const title = sanitizeScreenshotTitle(input.title);
    return `Screenshot_${title}-${formatPlaybackStamp(input.positionSeconds)}.${extension}`;
  }
  return `Screenshot_${formatScreenshotStamp(input.now)}.${extension}`;
}

export interface FrameCrop {
  /** Source crop rectangle in captured frame pixels. */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Convert the player's CSS-pixel rect into a crop rectangle inside the
 * captured tab frame. `frameWidth`/`frameHeight` are the captured surface
 * pixels, so display scaling / devicePixelRatio is handled automatically.
 */
export function computeFrameCrop(input: {
  rect: { left: number; top: number; width: number; height: number };
  viewportWidth: number;
  viewportHeight: number;
  frameWidth: number;
  frameHeight: number;
}): FrameCrop | null {
  const { rect, viewportWidth, viewportHeight, frameWidth, frameHeight } = input;
  if (
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    !Number.isFinite(frameWidth) ||
    !Number.isFinite(frameHeight) ||
    frameWidth <= 0 ||
    frameHeight <= 0 ||
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return null;
  }

  const left = Math.max(0, Math.min(viewportWidth, rect.left));
  const top = Math.max(0, Math.min(viewportHeight, rect.top));
  const right = Math.max(0, Math.min(viewportWidth, rect.left + rect.width));
  const bottom = Math.max(0, Math.min(viewportHeight, rect.top + rect.height));
  if (right <= left || bottom <= top) return null;

  const scaleX = frameWidth / viewportWidth;
  const scaleY = frameHeight / viewportHeight;
  const sx = Math.max(0, Math.round(left * scaleX));
  const sy = Math.max(0, Math.round(top * scaleY));
  const sw = Math.min(frameWidth - sx, Math.max(1, Math.round((right - left) * scaleX)));
  const sh = Math.min(frameHeight - sy, Math.max(1, Math.round((bottom - top) * scaleY)));
  if (sw <= 0 || sh <= 0) return null;
  return { sx, sy, sw, sh };
}

export type CaptureFrameResult =
  | { ok: true; blob: Blob; width: number; height: number }
  | {
      ok: false;
      reason: 'unsupported' | 'cancelled' | 'failed';
      message: string;
    };

interface DisplayMediaOptionsWithTab extends DisplayMediaStreamOptions {
  preferCurrentTab?: boolean;
  selfBrowserSurface?: 'include' | 'exclude';
  surfaceSwitching?: 'include' | 'exclude';
  suppressLocalAudioPlayback?: boolean;
}

type VideoFrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: () => void) => number;
};

function waitForVideoFrames(
  video: HTMLVideoElement,
  count: number,
  timeoutMs: number,
): Promise<void> {
  return new Promise((resolve) => {
    let remaining = Math.max(1, count);
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    const rvfc = (video as VideoFrameCallbackVideo).requestVideoFrameCallback;
    if (typeof rvfc === 'function') {
      const onFrame = () => {
        remaining -= 1;
        if (remaining <= 0) finish();
        else rvfc.call(video, onFrame);
      };
      rvfc.call(video, onFrame);
    }
  });
}

function waitForLoadedVideo(video: HTMLVideoElement, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (video.readyState >= 2 && video.videoWidth > 0) {
      resolve();
      return;
    }
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('resize', onLoaded);
      video.removeEventListener('error', onError);
      if (error) reject(error);
      else resolve();
    };
    const onLoaded = () => {
      if (video.videoWidth > 0) finish();
    };
    const onError = () => finish(new Error('Captured stream load failed.'));
    const timer = window.setTimeout(
      () => finish(new Error('Captured stream timed out.')),
      timeoutMs,
    );
    video.addEventListener('loadeddata', onLoaded);
    video.addEventListener('resize', onLoaded);
    video.addEventListener('error', onError);
  });
}

/**
 * Capture the current tab, hide the player chrome for a clean frame, crop the
 * video shell (mini popup or full card) and encode it as JPG/PNG. Any failure
 * is returned as a typed result so the UI can show an honest message.
 */
export async function captureElementFrame(
  element: HTMLElement,
  format: ScreenshotFormat = 'jpg',
): Promise<CaptureFrameResult> {
  if (
    typeof navigator === 'undefined' ||
    typeof document === 'undefined' ||
    !navigator.mediaDevices?.getDisplayMedia
  ) {
    return {
      ok: false,
      reason: 'unsupported',
      message: 'Screenshot is browser me available nahi hai.',
    };
  }

  let stream: MediaStream | null = null;
  let video: HTMLVideoElement | null = null;
  const alreadyCapturing = element.classList.contains('player-capturing');

  try {
    try {
      const options: DisplayMediaOptionsWithTab = {
        video: {
          displaySurface: 'browser',
          frameRate: { ideal: 30 },
        } as MediaTrackConstraints,
        audio: false,
        preferCurrentTab: true,
        selfBrowserSurface: 'include',
        surfaceSwitching: 'exclude',
      };
      stream = await navigator.mediaDevices.getDisplayMedia(options);
    } catch (error) {
      const name = (error as { name?: string } | null)?.name;
      if (name === 'NotAllowedError' || name === 'AbortError') {
        return { ok: false, reason: 'cancelled', message: 'Screenshot cancel ho gaya.' };
      }
      return {
        ok: false,
        reason: 'failed',
        message: 'Tab capture start nahi ho paya.',
      };
    }

    const track = stream.getVideoTracks()[0];
    if (!track) {
      return { ok: false, reason: 'failed', message: 'Video track nahi mila.' };
    }

    video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;

    try {
      await waitForLoadedVideo(video, 5000);
    } catch {
      return { ok: false, reason: 'failed', message: 'Capture stream load nahi hua.' };
    }
    try {
      await video.play();
    } catch {
      // The stream still paints frames even if play() rejects on some browsers.
    }

    // Hide the top/bottom chrome + overlays so only the video stage is captured.
    element.classList.add('player-capturing');
    await waitForVideoFrames(video, 2, 450);

    const frameWidth = video.videoWidth;
    const frameHeight = video.videoHeight;
    const crop = computeFrameCrop({
      rect: element.getBoundingClientRect(),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      frameWidth,
      frameHeight,
    });
    if (!crop) {
      return { ok: false, reason: 'failed', message: 'Player frame capture nahi hua.' };
    }

    const canvas = document.createElement('canvas');
    canvas.width = crop.sw;
    canvas.height = crop.sh;
    const context = canvas.getContext('2d');
    if (!context) {
      return { ok: false, reason: 'failed', message: 'Canvas available nahi hai.' };
    }
    context.drawImage(
      video,
      crop.sx,
      crop.sy,
      crop.sw,
      crop.sh,
      0,
      0,
      crop.sw,
      crop.sh,
    );

    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, mime, format === 'png' ? undefined : 0.9);
    });
    if (!blob) {
      return { ok: false, reason: 'failed', message: 'Screenshot encode nahi hua.' };
    }
    return { ok: true, blob, width: crop.sw, height: crop.sh };
  } catch {
    return { ok: false, reason: 'failed', message: 'Screenshot nahi ho paya.' };
  } finally {
    if (!alreadyCapturing) element.classList.remove('player-capturing');
    if (video) {
      try {
        video.pause();
      } catch {
        // Ignore.
      }
      video.srcObject = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore.
        }
      }
    }
  }
}

/** Trigger a browser download for the captured screenshot blob. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore.
    }
  }, 1500);
}
