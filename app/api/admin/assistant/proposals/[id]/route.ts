import { rejectProposal, ProposalError } from "@/lib/admin-assistant/proposals";
import { errorJson, json, rateLimited, requireAdmin } from "@/lib/admin-assistant/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  if (rateLimited("admin-reject", 40)) {
    return errorJson("rate_limited", "Too many requests. Wait a minute and retry.", 429);
  }
  const { id } = await context.params;
  if (!/^prop_[a-z0-9_]{6,60}$/.test(id)) {
    return errorJson("invalid_proposal", "Invalid proposal id", 400);
  }
  try {
    const proposal = await rejectProposal(id);
    return json({ ok: true, proposal });
  } catch (error) {
    if (error instanceof ProposalError) {
      return errorJson("proposal_failed", error.message, error.status);
    }
    console.error("AdminAssistant reject error:", (error as Error).message);
    return errorJson("reject_failed", "Could not reject this proposal", 500);
  }
}
