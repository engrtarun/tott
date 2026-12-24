<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

> **STOP - mandatory GitHub Issues rule (no issue, no work):** Before touching
> any file, creating a commit, or starting a deploy, search the repo Issues and
> create/reuse a tracked issue in `engrtarun/tott`. Every issue and PR must carry
> valid orthogonal facet labels (`type/*`, `area/*`, optional `status/*`,
> `priority/*`/`severity:*`, and context labels) — see the labels policy below
> and [`docs/GITHUB_ISSUES_WORKFLOW.md`](docs/GITHUB_ISSUES_WORKFLOW.md). PRs
> must reference an open issue (`Closes`/`Fixes`/`Resolves`/`Refs #N`) and pass
> the required **Issue & label gate** check. This applies to every change,
> including docs, one-line fixes, chores, skills, CI, and emergency fixes. There
> is no exception.

## GitHub labels policy (2026-12-23)

Baseline: 115 active labels on `engrtarun/tott` (12 GitHub defaults + 103 added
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

**Use multiple labels as orthogonal facets (target 3–6 per issue/PR, hard max 8):**

| Facet | Cardinality | Example |
| --- | --- | --- |
| What it is | Exactly 1 × `type/*` (legacy `bug` / `enhancement` only as fallback when no `type/*`) | `type/feature`, `type/bug` |
| Where it lives | 1–2 × `area/*` | `area/admin-assistant`, `area/qwen-bridge` |
| Where it is | 0–1 × `status/*` | `status/in-progress`, `status/needs-repro` |
| How urgent / severe | 0–1 × `priority/*` or `severity:*` | `priority/high`, `severity:critical` |
| Extra context | Use only what is needed from `platform/*`, `provider/*`, `ci/*`, `needs:*`; multi-provider work may carry several `provider/*` labels | `provider/grok`, `ci/actions`, `needs:verification` |

Example (`#7` multi-provider bridge): `type/feature`, `area/ai-providers`,
`provider/deepseek`, `provider/copilot`, `provider/gemini`, `provider/grok`,
`needs:verification`. This keeps filtering precise without inventing combined
mega-labels like `feature-ai-bridge-deepseek`. Avoid contradictory pairs
(`status/done` + `status/in-progress`, `type/bug` + `type/feature`) and keep
total labels at 8 or fewer so triage stays readable.

**Enforced on PRs:** `.github/workflows/issue-label-gate.yml` runs the required
`Issue & label gate` check, validating a linked open issue in this repository
plus the type/area/status/priority facets above. Full contract and CLI examples:
[`docs/GITHUB_ISSUES_WORKFLOW.md`](docs/GITHUB_ISSUES_WORKFLOW.md).
