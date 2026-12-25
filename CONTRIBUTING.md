# Contributing to TOTT

Thanks for helping improve `engrtarun/tott`! Every contribution — code, docs,
tests, workflow, or a one-line fix — follows the same issue-first workflow.

## Quick start

1. **Find or open an issue first.**
   Search open and closed issues in
   [`engrtarun/tott`](https://github.com/engrtarun/tott/issues) before starting.
   If none matches, open one using the Feature, Bug, or Task/Chore form.
   Blank issues are disabled. A maintainer will triage the issue type, labels,
   milestone, and priority; the issue must have a GitHub issue type and a
   milestone before implementation starts.
2. **Read the workflow contract:** [`docs/GITHUB_ISSUES_WORKFLOW.md`](docs/GITHUB_ISSUES_WORKFLOW.md).
   Coding agents should start with [`AGENTS.md`](AGENTS.md).
3. **Create a branch** using the Conventional Branch convention with the issue
   number:
   ```bash
   git checkout main
   git pull origin main
   git checkout -b feature/issue-<n>-short-description
   ```
   Use `feature/`, `bugfix/`, `chore/`, or `hotfix/` as appropriate.
4. **Set up and run locally** (Node 24 recommended):
   ```bash
   npm install
   npm run dev
   ```
5. **Make a focused change** that solves only the linked issue. Do not include
   unrelated work-in-progress files.
6. **Verify your change:**
   ```bash
   npm test
   npx tsc --noEmit
   npx eslint <changed-files>
   npm run build   # for user-facing or build-affecting changes
   ```
   For UI changes, check in a browser and include screenshots or a clear
   verification note in the PR.
7. **Commit with storytelling:** use Conventional Commits and explain **why**
   in the body, then reference the issue:
   ```text
   perf(live): serve cached snapshots before refreshing

   Live pages blocked on many YouTube channel scrapes, so opening /live was
   slow. Serve the cached snapshot immediately and refresh stale channels in
   the background instead.

   Refs #13
   ```
8. **Open a pull request** using the PR template. Put `Closes #<n>` or
   `Refs #<n>` in the **description**, add valid labels (3–6 orthogonal
   facets, maximum 8), and assign the milestone if it is not already on the
   linked issue. Wait for the required **Issue & label gate** check to pass.
9. **Close issues with evidence.** Include the PR/commit/deployment reference,
   checks run, live/browser verification when relevant, and remaining risk.

## Labels, milestones, and issue types

- Issue types: `Bug`, `Feature`, or `Task`.
- Required label facets: exactly one `type/*`, 1–2 `area/*`, optional one
  `status/*`, optional one `priority/*` or `severity:*`, and minimal context
  labels (`needs:verification`, `ci/actions`, etc.); 8 labels maximum.
- Check the live label list before proposing a new one:
  `gh api repos/engrtarun/tott/labels --paginate`. New labels require a
  documented reason (see the workflow guide).
- Every issue and PR belongs to a milestone naming a shippable outcome.

## Repo-local skills for agents

The repository ships MIT-licensed skills adapted/vendored from
[`github/awesome-copilot`](https://github.com/github/awesome-copilot):

- [`.opencode/skill/github-issues`](.opencode/skill/github-issues/SKILL.md) —
  issue search, creation, triage, labels, milestones, closure.
- [`.opencode/skill/commit-message-storyteller`](.opencode/skill/commit-message-storyteller/SKILL.md) —
  Conventional Commit and PR narratives.
- [`.opencode/skill/conventional-branch`](.opencode/skill/conventional-branch/SKILL.md) —
  branch naming.

See [`AGENTS.md`](AGENTS.md) and [`.opencode/skill/README.md`](.opencode/skill/README.md)
for how agents must pair them with the issue-first rule.

## Security and hygiene

- Never paste API keys, tokens, cookies, `.env` values, or private user data
  into issues, PRs, commits, logs, or screenshots.
- Do not weaken or bypass the PR governance gate, branch ruleset, or issue
  requirement.
- Leave unrelated dirty files and generated artifacts untouched.

Questions about the workflow? Open a Task/Chore issue or ask in an existing
related issue.
