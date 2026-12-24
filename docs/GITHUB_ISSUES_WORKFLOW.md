# GitHub Issues workflow — mandatory

> **No issue, no work.** Every change in `engrtarun/tott` — feature, bug fix,
> docs, chore, CI, deploy, research, or one-line emergency fix — must be tracked
> by a GitHub issue before any file is edited, committed, or pushed. Create or
> reuse the issue first; an issue opened after the work is a defect.

This guide is the implementation contract behind the top-level callout in
[`AGENTS.md`](../AGENTS.md) and the required `Issue & label gate` check.

## 1. The workflow

1. **Search first.** Search open and closed issues in `engrtarun/tott`
   (`repo:engrtarun/tott is:issue <topic>`, or `gh issue list --state all`).
   Reuse an existing issue; never open a duplicate. Reopen a closed issue if the
   problem returned.
2. **Create or reuse one issue before editing files.** Give it:
   - a specific title (about 72 characters or less);
   - a concrete objective/problem and scope;
   - checkable acceptance criteria;
   - an issue type (`Task`, `Feature`, or `Bug`) when available;
   - valid facet labels from the policy below.
3. **Keep the issue updated.** Link related issues, add evidence when scope or
   verification changes, and never paste API keys, tokens, `.env` values, or
   private data into an issue.
4. **Reference the issue in the PR description.** Add `Closes #N` when the PR
   completes the issue, or `Refs #N` while work is in progress. GitHub only
   auto-closes issues when `Closes`/`Fixes`/`Resolves #N` targets the default
   branch (`main`). Put the reference in the **PR description**, not only the
   title or a commit message, so the required check can verify it.
5. **Close only with evidence.** Before closing, record what changed, the
   commit or deployment reference, tests/checks run, and any remaining risk.

## 2. Label policy

Check the live labels before choosing one:
`gh api repos/engrtarun/tott/labels --paginate`. Prefer existing labels.
Creating a new label requires a documented deep reason in the issue/PR:
name near-match labels that were insufficient, the recurring scope, its
orthogonal namespace, and a description with a namespace-consistent color.
Never create vague, joke, duplicate, or single-use labels; never rename or
delete labels without owner approval.

Use **orthogonal facets** on issues and PRs (3–6 labels recommended):

| Facet | Rule | Examples |
| --- | --- | --- |
| What it is | Exactly one `type/*` (legacy `bug` / `enhancement` accepted only as fallback when no `type/*` is present) | `type/feature`, `type/bug`, `type/chore`, `type/docs` |
| Where it lives | 1–2 `area/*` labels | `area/home`, `area/deploy` |
| Where it is | 0–1 `status/*` | `status/in-progress`, `status/needs-repro` |
| Urgency / severity | 0–1 combined `priority/*` or `severity:*` | `priority/high`, `severity:critical` |
| Extra context | 0–2 normally from `platform/*`, `provider/*`, `ci/*`, `needs:*` (multi-provider work may carry several `provider/*` labels) | `ci/actions`, `provider/grok`, `needs:verification` |

Avoid combined mega-labels (for example `feature-ai-bridge-deepseek`) and
contradictory pairs (`status/done` + `status/in-progress`, `type/bug` +
`type/feature`). Keep total labels at **8 or fewer**.

## 3. CLI examples

```bash
# Find an existing issue first
gh issue list --repo engrtarun/tott --state all --search "home rails"

# Create a tracked issue with orthogonal facets
gh issue create --repo engrtarun/tott \
  --title "[Feature] Add ..." \
  --body "## Objective ..." \
  --label type/feature --label area/home --label needs:verification

# Open a PR that links the issue and carries valid facets
gh pr create --repo engrtarun/tott \
  --title "feat(home): add ..." \
  --body "Refs #9" \
  --label type/feature --label area/home --label needs:verification
```

## 4. The `Issue & label gate` check

Defined in [`.github/workflows/issue-label-gate.yml`](../.github/workflows/issue-label-gate.yml)
and [`.github/scripts/validate-pr-governance.mjs`](../.github/scripts/validate-pr-governance.mjs).
It runs on PR open, edit, reopen, sync, label/unlabel, and ready-for-review.

It fails when:

- the PR description has no same-repository issue reference
  (`Closes/Fixes/Resolves/Refs #N`) — cross-repo links do not count;
- none of the references resolves to an **open issue** (not a pull request);
- the type facet is missing or duplicated, or legacy `bug`/`enhancement` labels
  are duplicated;
- the PR has zero or more than two `area/*` labels;
- the PR has more than one `status/*` label;
- the PR has more than one `priority/*` / `severity:*` label;
- the PR has more than 8 labels total.

Draft PRs are skipped until marked ready for review. The validator checks out
the trusted base commit, uses read-only permissions, and never prints secrets.

### Branch protection / ruleset

`main` is protected by the active repository ruleset **Protect main: issue & label gate**:

- required status check `Issue & label gate` (from GitHub Actions, integration ID `15368`);
- `non_fast_forward` (no force-pushes);
- `deletion` (the branch cannot be deleted).

Because this is a personal repository, GitHub rejects adding the GitHub Actions
`Integration` as a bypass actor for repository rulesets. Automated Cloudflare
Worker cron commits to `data/runtime/**` authenticate as the repository admin,
and no workflow currently pushes to `main`. The ruleset therefore grants
`always` bypass only to the repository admin role while those direct pushes
exist. The required check still runs on every PR and is listed as required, but
an admin can bypass it; remove the admin bypass and move direct pushes to PRs
when a hard lock is desired.

## 5. Sources

- [GitHub Docs — Linking a pull request to an issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue)
- [GitHub Docs — About protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)
- [GitHub Docs — Available rules for rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)
- [GitHub Docs — Managing labels](https://docs.github.com/en/issues/using-labels-and-milestones-to-track-work/managing-labels)
