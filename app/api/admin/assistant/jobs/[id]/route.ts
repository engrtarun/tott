import { getJob } from "@/lib/admin-assistant/jobs";
import { errorJson, json, requireAdmin } from "@/lib/admin-assistant/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const { id } = await context.params;
  if (!/^job_[a-z0-9_]{6,40}$/.test(id)) {
    return errorJson("invalid_job", "Invalid job id", 400);
  }
  const job = await getJob(id);
  if (!job) return errorJson("not_found", "Job not found or expired", 404);
  return json({ job });
}
