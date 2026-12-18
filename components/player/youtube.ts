// YouTube IFrame API typings + singleton loader shared by the Arc-style player.

export type YTPlayer = {
  destroy: () => void;
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume: (volume: number) => void;
  getVolume?: () => number;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  setPlaybackRate: (rate: number) => void;
  getPlaybackRate?: () => number;
  getDuration: () => number;
  getCurrentTime: () => number;
  getVideoLoadedFraction?: () => number;
  getPlayerState: () => number;
  setSize: (width: number, height: number) => void;
  getAvailableQualityLevels?: () => string[];
  getPlaybackQuality?: () => string;
  setPlaybackQuality?: (quality: string) => void;
  getOption?: (module: string, option: string) => unknown;
  setOption?: (module: string, option: string, value: unknown) => void;
  loadModule?: (module: string) => void;
  unloadModule?: (module: string) => void;
};

export type YTPlayerEvent = {
  data: number;
  target: YTPlayer;
};

export type YTNamespace = {
  Player: new (
    element: HTMLElement,
    options: {
      videoId: string;
      /** Embed host, e.g. https://www.youtube-nocookie.com (privacy-enhanced mode). */
      host?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: YTPlayerEvent) => void;
        onStateChange?: (event: YTPlayerEvent) => void;
        onError?: (event: YTPlayerEvent) => void;
      };
    },
  ) => YTPlayer;
};

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let youtubeApiPromise: Promise<void> | null = null;

export function loadYouTubeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  if (youtubeApiPromise) return youtubeApiPromise;

  youtubeApiPromise = new Promise<void>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve();
    };

    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      youtubeApiPromise = null;
      reject(new Error('YouTube player failed to load'));
    };
    document.head.appendChild(script);
  });

  return youtubeApiPromise;
}

export function ytErrorMessage(code: number): string {
  switch (code) {
    case 2:
      return 'Request me galat video id thi.';
    case 5:
      return 'HTML5 player me ye video play nahi ho payi.';
    case 100:
      return 'Video delete ho chuki hai ya private hai.';
    case 101:
    case 150:
      return 'Is video ke owner ne embed playback allow nahi kiya hai.';
    default:
      return 'YouTube video is waqt play nahi ho payi.';
  }
}

export function youtubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

export function embedBaseUrl(videoId: string): string {
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`;
}

/**
 * Same-origin helper page embedded inside Document Picture-in-Picture. The PiP
 * window starts as about:blank, which strips the HTTP Referer and triggers
 * YouTube's "Error 153"; loading this page in an iframe inside the PiP window
 * restores a real Referer and lets the embed play.
 */
export function pipEmbedPageUrl(params: {
  videoId: string;
  start: number;
  title: string;
  muted: boolean;
}): string {
  const search = new URLSearchParams({
    v: params.videoId,
    t: String(Math.max(0, Math.floor(params.start))),
    title: params.title,
    mute: params.muted ? '1' : '0',
  });
  return `${window.location.origin}/player-pip.html?${search.toString()}`;
}
