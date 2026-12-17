import { listSkillCategories, searchSkills, skillStats } from "@/lib/admin-assistant/skills";
import { json, requireAdmin } from "@/lib/admin-assistant/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") ?? "").trim();
  const category = (url.searchParams.get("category") ?? "").trim();
  const limitRaw = Number(url.searchParams.get("limit") ?? "8");
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(20, Math.floor(limitRaw))) : 8;
  const stats = skillStats();
  const categories = listSkillCategories();
  const skills = query || category ? searchSkills({ query, category, limit }) : [];
  return json({ total: stats.total, categories, skills });
}
