// Shared cron authentication for automation endpoints.
//
// Two credentials are accepted:
// - SCHEDULER_SECRET: the dedicated secret shared with the Cloudflare cron
//   Worker (tott-cron-scheduler). This is the primary scheduler.
// - CRON_SECRET: the legacy GitHub Actions secret, kept as a backup trigger.
//
// Routes that call this need the Node.js runtime (node:crypto).

import { timingSafeEqual } from "node:crypto";

export function bearerToken(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

export function secretEquals(supplied: string, expected: string | undefined): boolean {
  if (!supplied || !expected || supplied.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
  } catch {
    return false;
  }
}

/** True for either the Cloudflare scheduler secret or the legacy cron secret. */
export function isCronRequest(request: Request): boolean {
  const supplied = bearerToken(request);
  if (!supplied) return false;
  return (
    secretEquals(supplied, process.env.SCHEDULER_SECRET) ||
    secretEquals(supplied, process.env.CRON_SECRET)
  );
}

/** True only for the dedicated Cloudflare scheduler secret. */
export function isSchedulerRequest(request: Request): boolean {
  return secretEquals(bearerToken(request), process.env.SCHEDULER_SECRET);
}
