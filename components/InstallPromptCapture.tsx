'use client';

import { useRef } from 'react';
import { useServerInsertedHTML } from 'next/navigation';

/**
 * Captures the PWA install prompt before hydration, otherwise a fast Chrome
 * `beforeinstallprompt` event is lost and the Install button has nothing to
 * call.
 *
 * Rendered through `useServerInsertedHTML` instead of a JSX `<script>` tag:
 * the script is streamed once in the initial HTML (so it still runs before
 * React hydrates) without React ever owning a `<script>` element, which avoids
 * the dev overlay "Encountered a script tag while rendering React component"
 * error. It only acts on `window`, so running once for the document is enough.
 */
const INSTALL_PROMPT_CAPTURE =
  'window.__tottInstallPrompt=null;' +
  'window.addEventListener("beforeinstallprompt",function(e){' +
  'e.preventDefault();' +
  'window.__tottInstallPrompt=e;' +
  'window.dispatchEvent(new Event("tott-install-ready"));' +
  '});';

export default function InstallPromptCapture() {
  const inserted = useRef(false);

  useServerInsertedHTML(() => {
    if (inserted.current) return null;
    inserted.current = true;
    return (
      <script dangerouslySetInnerHTML={{ __html: INSTALL_PROMPT_CAPTURE }} />
    );
  });

  return null;
}
