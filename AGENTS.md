## GitHub labels policy (2026-12-23)

Baseline: 119 active labels on `engrtarun/tott` (12 GitHub defaults + 107 added
from researched taxonomies: GitHub Docs, `anomalyco/opencode`, `vercel/next.js`).
Check the live list first
(`gh api repos/engrtarun/tott/labels --paginate`) and prefer existing labels.

**Creating a label is allowed, but requires a deep reason.** If no existing label
fits, an agent may create a new one only after documenting, in the issue/PR or
the work log, all of:
1. Why each near-match existing label is insufficient (name the candidates).
2. The exact scope it covers in this repo (module, workflow, provider, or triage
   state) and why that scope is recurring, not a one-off.
3. Which namespace it belongs to and how it stays orthogonal to siblings:
   `area/*`, `type/*`, `status/*`, `priority/*`, `severity:*`, `platform/*`,
   `provider/*`, `ci/*`, `needs:*`.
4. A concise description and namespace-consistent hex color on creation.

Never create vague, joke, duplicate, or single-use labels; never rename or delete
existing labels without explicit owner approval.

**Use multiple labels as orthogonal facets (recommended 3–6 per issue/PR):**

| Facet | Cardinality | Example |
| --- | --- | --- |
| What it is | 1 × `type/*` (or default `bug` / `enhancement`) | `type/feature`, `type/bug` |
| Where it lives | 1–2 × `area/*` | `area/admin-assistant`, `area/qwen-bridge` |
| Where it is | 0–1 × `status/*` | `status/in-progress`, `status/needs-repro` |
| How urgent / severe | 0–1 × `priority/*` or `severity:*` | `priority/high`, `severity:critical` |
| Extra context | 0–2 × `platform/*`, `provider/*`, `ci/*`, `needs:*` | `provider/grok`, `ci/skip-ci`, `needs:verification` |

Example (`#7` multi-provider bridge): `type/feature`, `area/ai-providers`,
`provider/deepseek`, `provider/copilot`, `provider/gemini`, `provider/grok`,
`needs:verification`. This keeps filtering precise without
inventing combined mega-labels like `feature-ai-bridge-deepseek`. Avoid
contradictory pairs (`status/done` + `status/in-progress`, `type/bug` +
`type/feature`) and keep total labels under ~8 so triage stays readable.
