#!/usr/bin/env node
/**
 * Prints the snippet that hands a logged-in chat.qwen.ai session to the bridge.
 *
 *   npm run qwen:login
 *
 * Qwen authorises file uploads (the step an image edit needs) through its web
 * session cookies, so a bearer token alone gets 401. The snippet reads the
 * token and cookies from the page and POSTs them to the loopback bridge, which
 * stores them in .qwen/session.json. Nothing is written to disk by hand and the
 * token never appears in a shell command.
 */
import { spawn } from "node:child_process";

const BRIDGE = (process.env.QWEN_IMAGE_URL || "http://127.0.0.1:8090").replace(/\/+$/, "");

const snippet = `(()=>{fetch(${JSON.stringify(`${BRIDGE}/__session`)},{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:localStorage.getItem("token")||"",cookie:document.cookie,user_agent:navigator.userAgent})}).then(r=>r.json()).then(j=>console.log("TOTT session:",j)).catch(e=>console.error("TOTT session failed:",e))})()`;

const line = "─".repeat(72);

console.log(`
${line}
Qwen session -> TOTT bridge
${line}

1. Open https://chat.qwen.ai in the browser where you are logged in.
2. Open DevTools (F12) -> Console tab.
   If Chrome refuses the paste, type:  allow pasting
3. Paste this one-liner and press Enter:

${snippet}

4. Expect:  TOTT session: { ok: true, cookies: N, token: true }
   Then run:  npm run qwen:poster -- --ids <videoId>
${line}
`);

// Put it on the clipboard so step 3 is a single Ctrl+V.
if (process.platform === "win32") {
  try {
    const child = spawn("clip", [], { stdio: ["pipe", "ignore", "ignore"] });
    child.stdin.end(snippet);
    child.on("exit", (code) => {
      if (code === 0) console.log("(snippet copied to clipboard)\n");
    });
  } catch {
    // Clipboard is a convenience; the printed snippet is enough.
  }
}
