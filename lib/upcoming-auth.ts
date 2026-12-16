// Auth helpers for the Next on ToTT automation routes. Mirrors the
// admin-session / CRON_SECRET split used by /api/hero/refresh.

import { timingSafeEqual } from "node:crypto";
import { isAdminRequest } from "./admin-auth";

export function isUpcomingCronRequest(request: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const header = request.headers.get("authorization") ?? "";
  const supplied = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!supplied || supplied.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
  } catch {
    return false;
  }
}

export function upcomingRequestRole(request: Request): { admin: boolean; cron: boolean } {
  return {
    admin: isAdminRequest(request),
    cron: isUpcomingCronRequest(request),
  };
}
