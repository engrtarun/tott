import { approveProposal, ProposalError } from "@/lib/admin-assistant/proposals";
import {
  errorJson,
  json,
  rateLimited,
  readJsonBody,
  requireAdmin,
} from "@/lib/admin-assistant/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

/**
 * Execute one pending proposal. The client never supplies mutation arguments:
 * they are re-validated from the stored proposal record. High-risk proposals
 * require `confirm: "DELETE"` from the typed confirmation dialog.
 */
export async function POST(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  if (rateLimited("admin-execute", 30)) {
    return errorJson("rate_limited", "Too many approval requests. Wait a minute and retry.", 429);
  }
  const parsed = await readJsonBody(request, MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const proposalId = typeof body.proposalId === "string" ? body.proposalId.trim() : "";
  if (!/^prop_[a-z0-9_]{6,60}$/.test(proposalId)) {
    return errorJson("invalid_proposal", "Invalid proposal id", 400);
  }
  const confirm = body.confirm === true || body.confirm === "DELETE";

  try {
    const result = await approveProposal(proposalId, { confirm });
    return json({
      ok: true,
      proposal: result.proposal,
      ...(result.job ? { job: result.job } : {}),
    });
  } catch (error) {
    if (error instanceof ProposalError) {
      return errorJson("proposal_failed", error.message, error.status);
    }
    console.error("AdminAssistant execute error:", (error as Error).message);
    return errorJson("execute_failed", "Could not apply this proposal", 500);
  }
}
