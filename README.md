# GitHub Issues & Labels workflow — reference snapshot

Isolated, orphan branch containing **only** the reusable GitHub issues/labels
workflow that was set up in `engrtarun/tott` on 2026-12-23. No application code,
no runtime state, no secrets.

## Contents

| File | Purpose |
| --- | --- |
| `AGENTS.md` | The exact labels policy + multi-label facet guidance used in tott |
| `docs/GITHUB_LABELS_TAXONOMY.md` | Full 119-label researched taxonomy with descriptions & colors |
| `labels.json` | Machine-readable label set for automation |
| `scripts/setup-github-labels.mjs` | Idempotent installer for any repo (`REPO=owner/name node ...`) |

## How to reuse in another project

1. Copy `AGENTS.md` section `## GitHub labels policy` into the target project's
   `AGENTS.md` (adapt module/provider examples to that repo).
2. Copy `labels.json` and `scripts/setup-github-labels.mjs`, then run
   `gh auth login` followed by
   `REPO=owner/name node scripts/setup-github-labels.mjs`.
3. Keep the multi-label facet rule (3–6 orthogonal labels per issue/PR).

## Research sources

- https://docs.github.com/en/issues/using-labels-and-milestones-to-track-work/managing-labels
- https://github.com/anomalyco/opencode/labels (78 labels)
- https://github.com/vercel/next.js/labels (89 labels)

## Maintenance (important)

This branch and tag `github-labels-workflow-v1` are **immutable snapshots**. They do **not** auto-update
when the main project's `AGENTS.md` or labels change. The canonical, living copy
is `AGENTS.md` + labels on `main` of `engrtarun/tott`; when the policy evolves,
update this reference branch and cut a new tag (e.g. `-v2`).

## Enforcement note

`AGENTS.md` is read by agents that support it (OpenCode, Copilot, Claude Code);
it is guidance, not a mechanical gate. To guarantee compliance, add a CI check
for issue links and valid label facets on PRs.

— Compiled by **Hy4** (OpenCode · Hy4 flash Free), 2026-12-23
