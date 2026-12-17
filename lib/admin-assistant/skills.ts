// Progressive-disclosure access to the bundled skill vault.
//
// `skills.generated.ts` is built from the local vault by
// scripts/build-skills-index.mjs. Search returns metadata only; instructions
// are loaded on demand through `load_skill` so the context stays small.

import { SKILLS_INDEX, type SkillRecord } from "./skills.generated.ts";

export type SkillSummary = {
  name: string;
  description: string;
  category: string;
  tags: string[];
  path: string;
};

export type SkillStats = {
  total: number;
  categories: number;
  generatedAt: string;
};

function toSummary(skill: SkillRecord): SkillSummary {
  return {
    name: skill.name,
    description: skill.description,
    category: skill.category,
    tags: skill.tags,
    path: skill.path,
  };
}

export function skillStats(): SkillStats {
  const categories = new Set(SKILLS_INDEX.skills.map((skill) => skill.category));
  return {
    total: SKILLS_INDEX.skills.length,
    categories: categories.size,
    generatedAt: SKILLS_INDEX.generatedAt,
  };
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9+#.-]+/)
    .filter((token) => token.length >= 2);
}

export function searchSkills(input: {
  query?: string;
  category?: string;
  limit?: number;
}): SkillSummary[] {
  const limit = Math.max(1, Math.min(12, Math.floor(input.limit ?? 6)));
  const category = input.category?.trim().toLowerCase();
  const query = input.query?.trim().toLowerCase() ?? "";
  const queryTokens = tokens(query);

  const rows = SKILLS_INDEX.skills
    .filter((skill) => !category || skill.category.toLowerCase() === category)
    .map((skill) => {
      const name = skill.name.toLowerCase();
      const description = skill.description.toLowerCase();
      const tags = skill.tags.join(" ").toLowerCase();
      let score = 0;
      if (query) {
        if (name === query) score += 100;
        if (name.startsWith(query)) score += 35;
        if (name.includes(query)) score += 20;
        if (description.includes(query)) score += 12;
        if (tags.includes(query)) score += 8;
        for (const token of queryTokens) {
          if (name.includes(token)) score += 6;
          if (description.includes(token)) score += 2;
          if (tags.includes(token)) score += 2;
        }
      } else {
        score = 1;
      }
      return { skill, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name))
    .slice(0, limit);

  return rows.map((entry) => toSummary(entry.skill));
}

export function loadSkill(rawName: string): {
  name: string;
  description: string;
  category: string;
  path: string;
  instructions: string;
  truncated: boolean;
} | null {
  const wanted = rawName.trim().toLowerCase();
  if (!wanted) return null;
  const skill =
    SKILLS_INDEX.skills.find((entry) => entry.name.toLowerCase() === wanted) ??
    SKILLS_INDEX.skills.find((entry) => entry.name.toLowerCase().includes(wanted));
  if (!skill) return null;
  const cap = 12_000;
  return {
    name: skill.name,
    description: skill.description,
    category: skill.category,
    path: skill.path,
    instructions: skill.instructions.slice(0, cap),
    truncated: skill.bytes > cap,
  };
}

export function listSkillCategories(): Array<{ category: string; count: number }> {
  const counts = new Map<string, number>();
  for (const skill of SKILLS_INDEX.skills) {
    counts.set(skill.category, (counts.get(skill.category) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
}
