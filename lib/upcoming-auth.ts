// Auth helpers for the Next on ToTT automation routes. Mirrors the
// admin-session / cron split used by /api/hero/refresh.

import { isAdminRequest } from "./admin-auth";
import { isCronRequest } from "./cron-auth";

export function isUpcomingCronRequest(request: Request): boolean {
  return isCronRequest(request);
}

export function upcomingRequestRole(request: Request): { admin: boolean; cron: boolean } {
  return {
    admin: isAdminRequest(request),
    cron: isUpcomingCronRequest(request),
  };
}
