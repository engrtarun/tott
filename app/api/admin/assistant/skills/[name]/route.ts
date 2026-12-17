import { listSkillCategories, loadSkill } from "@/lib/admin-assistant/skills";
import { errorJson, json, requireAdmin } from "@/lib/admin-assistant/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ name: string }> },
) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const { name } = await context.params;
  const decoded = decodeURIComponent(name).trim();
  if (!decoded) return errorJson("invalid_name", "Skill name is required", 400);
  const skill = loadSkill(decoded);
  if (!skill) return errorJson("not_found", `Skill not found: ${decoded}`, 404);
  return json({
    name: skill.name,
    description: skill.description,
    category: skill.category,
    path: skill.path,
    instructions: skill.instructions,
    truncated: skill.truncated,
    categories: listSkillCategories(),
  });
}
